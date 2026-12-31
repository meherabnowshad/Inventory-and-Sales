import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto';
import { PurchaseOrderLineDto } from './dto/purchase-order-line.dto';
import { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto';
import { mapPurchaseOrderToResponse } from './purchase-order.mapper';
import {
  alreadyReceived,
  busy,
  isPoNumberTaken,
  noLines,
  notEditable,
  translatePurchaseOrderError,
  translateReceiveError,
} from './purchase-order-errors';
import { assertTransition } from './purchase-order-status';
import { lineTotal, purchaseOrderTotal } from './purchase-order-totals';

// Everything a response needs, read again after every write so the total is the one the database holds
const PO_INCLUDE = {
  supplier: { select: { id: true, name: true } },
  lines: {
    orderBy: { id: 'asc' },
    include: { product: { select: { sku: true, name: true } } },
  },
} satisfies Prisma.PurchaseOrderInclude;

// A save can wait for another request on the same PO, so give the transaction more than the 5 s default
const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };
// A new PO number can already be taken (someone typed it by hand); ask the sequence again
const NUMBER_ATTEMPTS = 3;

const toDay = (value: string) => new Date(`${value}T00:00:00.000Z`);

// Business rules for purchase orders (FR-PO-01 to 05), used by purchase-orders.controller.ts.
// Receiving is done (IMS-21), the list and search is IMS-23
@Injectable()
export class PurchaseOrdersService {
  private readonly logger = new Logger(PurchaseOrdersService.name);

  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreatePurchaseOrderDto, createdBy: bigint) {
    this.assertDates(dto.orderDate, dto.expectedDate ?? null);
    this.assertLines(dto.lines);

    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          await this.assertSupplierUsable(tx, dto.supplierId);
          await this.assertProductsUsable(tx, dto.lines);
          const [{ number }] = await tx.$queryRaw<{ number: string }[]>`
            SELECT next_purchase_order_number() AS number`;
          const created = await tx.purchaseOrder.create({
            data: {
              poNumber: number,
              supplierId: BigInt(dto.supplierId),
              orderDate: toDay(dto.orderDate),
              expectedDate: dto.expectedDate ? toDay(dto.expectedDate) : null,
              createdBy,
              lines: { create: dto.lines.map((line) => this.lineData(line)) },
            },
            select: { id: true },
          });
          return this.load(tx, created.id);
        }, TX_OPTIONS);
      } catch (e) {
        // Only a taken PO number is worth another try; any other error is reported as it is
        if (isPoNumberTaken(e)) {
          if (attempt < NUMBER_ATTEMPTS) {
            this.logger.warn(`PO number already taken, asking the sequence again (try ${attempt})`);
            continue;
          }
          this.logger.error(`No free PO number after ${NUMBER_ATTEMPTS} tries: ${String(e)}`);
          throw busy();
        }
        throw translatePurchaseOrderError(e);
      }
    }
  }

  async findOne(id: number) {
    return this.load(this.prisma, BigInt(id));
  }

  async update(id: number, dto: UpdatePurchaseOrderDto) {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException('At least one field must be provided');
    }
    if (dto.lines) this.assertLines(dto.lines);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Lock the PO first: every write below waits here, and a parallel Order cannot slip in between
        const current = await this.lockHeader(tx, BigInt(id));
        if (current.status !== 'DRAFT') throw notEditable();

        this.assertDates(
          dto.orderDate ?? current.orderDate,
          dto.expectedDate === undefined ? current.expectedDate : dto.expectedDate,
        );
        // A supplier that went inactive after the draft was saved may stay; choosing a new one must be active
        if (dto.supplierId !== undefined && BigInt(dto.supplierId) !== current.supplierId) {
          await this.assertSupplierUsable(tx, dto.supplierId);
        }
        if (dto.lines) {
          const kept = await tx.purchaseOrderLine.findMany({
            where: { poId: current.id },
            select: { productId: true },
          });
          await this.assertProductsUsable(
            tx,
            dto.lines,
            new Set(kept.map((line) => line.productId)),
          );
        }

        await tx.purchaseOrder.update({
          where: { id: current.id },
          data: {
            supplierId: dto.supplierId === undefined ? undefined : BigInt(dto.supplierId),
            orderDate: dto.orderDate === undefined ? undefined : toDay(dto.orderDate),
            expectedDate:
              dto.expectedDate === undefined
                ? undefined
                : dto.expectedDate === null
                  ? null
                  : toDay(dto.expectedDate),
            updatedAt: new Date(),
          },
        });
        if (dto.lines) {
          await tx.purchaseOrderLine.deleteMany({ where: { poId: current.id } });
          await tx.purchaseOrderLine.createMany({
            data: dto.lines.map((line) => ({ poId: current.id, ...this.lineData(line) })),
          });
        }
        return this.load(tx, current.id);
      }, TX_OPTIONS);
    } catch (e) {
      throw translatePurchaseOrderError(e);
    }
  }

  // POST /:id/order and /:id/cancel (FR-PO-04)
  order(id: number) {
    return this.move(id, 'ORDERED');
  }

  cancel(id: number) {
    return this.move(id, 'CANCELLED');
  }

  // POST /:id/receive (FR-PO-05)
  async receive(id: number, receivedBy: bigint) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await this.lockHeader(tx, BigInt(id));
        // Read under the row lock, so a request that waited for the winner lands here too
        if (current.status === 'RECEIVED') throw alreadyReceived();
        assertTransition(current.status, 'RECEIVED');

        const lines = await tx.purchaseOrderLine.findMany({
          where: { poId: current.id },
          select: { productId: true, quantity: true },
          orderBy: { productId: 'asc' },
        });
        for (const line of lines) {
          const updated = await tx.product.update({
            where: { id: line.productId },
            data: { stockQty: { increment: line.quantity } },
            select: { stockQty: true },
          });
          await tx.stockMovement.create({
            data: {
              productId: line.productId,
              type: 'RECEIPT',
              quantity: line.quantity,
              stockBefore: updated.stockQty - line.quantity,
              stockAfter: updated.stockQty,
              refType: 'PURCHASE_ORDER',
              refId: current.id,
              userId: receivedBy,
            },
          });
        }

        await tx.purchaseOrder.update({
          where: { id: current.id },
          data: {
            status: 'RECEIVED',
            receivedBy,
            receivedAt: new Date(),
            updatedAt: new Date(),
          },
        });
        return this.load(tx, current.id);
      }, TX_OPTIONS);
    } catch (e) {
      throw translateReceiveError(e);
    }
  }

  private async move(id: number, target: 'ORDERED' | 'CANCELLED') {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await this.lockHeader(tx, BigInt(id));
        assertTransition(current.status, target);
        if (target === 'ORDERED') {
          const lines = await tx.purchaseOrderLine.count({ where: { poId: current.id } });
          if (lines === 0) throw noLines();
          await this.assertStillActive(tx, current.id, current.supplierId);
        }
        await tx.purchaseOrder.update({
          where: { id: current.id },
          data: { status: target, updatedAt: new Date() },
        });
        return this.load(tx, current.id);
      }, TX_OPTIONS);
    } catch (e) {
      throw translatePurchaseOrderError(e);
    }
  }

  // Order only (BA, 28 Dec 2026): the supplier and every product may have been deactivated after the Draft was saved
  private async assertStillActive(tx: Prisma.TransactionClient, poId: bigint, supplierId: bigint) {
    const supplier = await tx.supplier.findUnique({
      where: { id: supplierId },
      select: { isActive: true },
    });
    if (!supplier?.isActive) {
      throw new UnprocessableEntityException({
        code: 'SUPPLIER_INACTIVE',
        message: 'The supplier is inactive. Choose an active supplier before ordering',
      });
    }
    const inactive = await tx.product.findFirst({
      where: { isActive: false, poLines: { some: { poId } } },
      select: { sku: true },
      orderBy: { id: 'asc' },
    });
    if (inactive) {
      throw new UnprocessableEntityException({
        code: 'PRODUCT_INACTIVE',
        message: `Product ${inactive.sku} is inactive. Remove it from the purchase order before ordering`,
      });
    }
  }

  private async load(client: Prisma.TransactionClient | PrismaService, id: bigint) {
    const po = await client.purchaseOrder.findUnique({ where: { id }, include: PO_INCLUDE });
    if (!po) throw new NotFoundException(`Purchase order ${id} not found`);
    return mapPurchaseOrderToResponse(po);
  }

  // SELECT ... FOR UPDATE: the row stays locked until this transaction ends
  private async lockHeader(tx: Prisma.TransactionClient, id: bigint) {
    const rows = await tx.$queryRaw<
      {
        id: bigint;
        status: string;
        supplier_id: bigint;
        order_date: string;
        expected_date: string | null;
      }[]
    >`
      SELECT id, status, supplier_id, order_date::text AS order_date, expected_date::text AS expected_date
      FROM purchase_orders WHERE id = ${id} FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new NotFoundException(`Purchase order ${id} not found`);
    return {
      id: row.id,
      status: row.status,
      supplierId: row.supplier_id,
      orderDate: row.order_date,
      expectedDate: row.expected_date,
    };
  }

  private lineData(line: PurchaseOrderLineDto) {
    return {
      productId: BigInt(line.productId),
      quantity: line.quantity,
      // String keeps the value exact; a JS number like 0.1 would carry binary rounding
      unitCost: new Prisma.Decimal(String(line.unitCost)).toFixed(2),
    };
  }

  private assertDates(orderDate: string, expectedDate: string | null) {
    // Both are YYYY-MM-DD, so comparing the text compares the days
    if (expectedDate !== null && expectedDate < orderDate) {
      throw new BadRequestException('expectedDate cannot be before orderDate');
    }
  }

  // Same product twice, or a line or total the database could not hold, is the client's mistake: 400
  private assertLines(lines: PurchaseOrderLineDto[]) {
    const seen = new Set<number>();
    for (const line of lines) {
      if (seen.has(line.productId)) {
        throw new BadRequestException({
          code: 'DUPLICATE_PRODUCT',
          message: `Product ${line.productId} is on this purchase order more than once. Use one line per product`,
        });
      }
      seen.add(line.productId);
    }
    // The DTO already limits each field, so a RangeError here can only mean a total the database column cannot hold (Decimal(12,2)).
    // Any other error is a real bug and is left to Nest to log as a 500
    lines.forEach((line, index) => {
      try {
        lineTotal(line.quantity, line.unitCost);
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        throw new BadRequestException(
          `Line ${index + 1} total is too large. Lower the quantity or the unit cost`,
        );
      }
    });
    try {
      purchaseOrderTotal(lines.map((line) => ({ ...line, productId: BigInt(line.productId) })));
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      throw new BadRequestException(
        'The order total is too large. Remove a line or lower a quantity or a unit cost',
      );
    }
  }

  private async assertSupplierUsable(tx: Prisma.TransactionClient, supplierId: number) {
    const supplier = await tx.supplier.findUnique({
      where: { id: BigInt(supplierId) },
      select: { isActive: true },
    });
    if (!supplier) {
      throw new BadRequestException({
        code: 'SUPPLIER_NOT_FOUND',
        message: `Supplier ${supplierId} does not exist`,
      });
    }
    if (!supplier.isActive) {
      throw new UnprocessableEntityException({
        code: 'SUPPLIER_INACTIVE',
        message: 'Inactive suppliers cannot be chosen for a purchase order',
      });
    }
  }

  // Every product must exist. A product that is already on the PO may stay even if it went inactive
  private async assertProductsUsable(
    tx: Prisma.TransactionClient,
    lines: PurchaseOrderLineDto[],
    alreadyOnPo: Set<bigint> = new Set(),
  ) {
    const products = await tx.product.findMany({
      where: { id: { in: lines.map((line) => BigInt(line.productId)) } },
      select: { id: true, isActive: true },
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    for (const line of lines) {
      const product = byId.get(BigInt(line.productId));
      if (!product) {
        throw new BadRequestException({
          code: 'PRODUCT_NOT_FOUND',
          message: `Product ${line.productId} does not exist`,
        });
      }
      if (!product.isActive && !alreadyOnPo.has(product.id)) {
        throw new UnprocessableEntityException({
          code: 'PRODUCT_INACTIVE',
          message: `Product ${line.productId} is inactive and cannot be added to a purchase order`,
        });
      }
    }
  }
}
