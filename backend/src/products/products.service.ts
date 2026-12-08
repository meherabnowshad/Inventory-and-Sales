import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, Product } from '@prisma/client';
import { writeAudit } from '../audit/write-audit';
import { UserRole } from '../auth/constants/roles';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProductDto } from './dto/create-product.dto';
import { ListProductsQueryDto, ProductSort } from './dto/list-products-query.dto';
import { UpdateProductDto } from './dto/update-product.dto';

// FR-PRD-03: shown to the user, never blocks the save
const BELOW_COST_WARNING = {
  code: 'SELLING_BELOW_PURCHASE',
  message: 'Selling price is below purchase price',
};

// FR-PRD-06: the sort names the client sends, mapped to Product fields. A fixed map, so the client
// can never choose a column by name
const PRODUCT_SORT_FIELDS: Record<ProductSort, 'name' | 'sku' | 'stockQty'> = {
  name: 'name',
  sku: 'sku',
  stock: 'stockQty',
};

// BA decision on IMS-12: who may see the purchase price. An allow-list, so a role added later sees no
// cost until someone decides it should. Sales Staff is left out
const ROLES_THAT_SEE_COST: readonly string[] = [UserRole.Administrator, UserRole.StoreStaff];

// BA decision on IMS-12: who may list inactive products (status=inactive or status=all), to find and
// reactivate them. The same two roles that may edit products (IMS-10)
const ROLES_THAT_SEE_INACTIVE: readonly string[] = [UserRole.Administrator, UserRole.StoreStaff];

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  // id and createdBy are BigInt, which JSON cannot serialise: id becomes a number, createdBy is left out.
  // Prices are sent as strings with 2 decimals ("950.00"), as in the SRS examples.
  // showCost = false (Sales Staff, BA decision on IMS-12) leaves purchasePrice out of the response, not
  // null. The below-cost warning goes too: it would tell the reader that the cost is above the price
  private toResponse(p: Product, showCost: boolean) {
    return {
      id: Number(p.id),
      sku: p.sku,
      name: p.name,
      categoryId: p.categoryId,
      ...(showCost && { purchasePrice: p.purchasePrice.toFixed(2) }),
      sellingPrice: p.sellingPrice.toFixed(2),
      minStock: p.minStock,
      stockQty: p.stockQty,
      isActive: p.isActive,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      // FR-PRD-03: selling below purchase is allowed, the client only gets a warning
      ...(showCost && {
        warnings: p.sellingPrice.lt(p.purchasePrice) ? [BELOW_COST_WARNING] : [],
      }),
    };
  }

  // P2002 = Prisma unique violation. Only products_sku_ci can fire it here, so it means the SKU is taken
  private rethrowIfSkuTaken(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new ConflictException({
        code: 'SKU_TAKEN',
        message: 'A product with this SKU already exists (case is ignored)',
      });
    }
    throw e;
  }

  private skuLocked(): UnprocessableEntityException {
    return new UnprocessableEntityException({
      code: 'SKU_LOCKED',
      message: 'The SKU cannot change once the product has a stock movement',
    });
  }

  // The category must exist and be active (BR-11: inactive categories cannot be used for new things)
  private async assertCategoryUsable(categoryId: number) {
    const category = await this.prisma.category.findUnique({ where: { id: categoryId } });
    if (!category) {
      throw new UnprocessableEntityException({
        code: 'CATEGORY_NOT_FOUND',
        message: `Category ${categoryId} does not exist`,
        field: 'categoryId',
      });
    }
    if (!category.isActive) {
      throw new UnprocessableEntityException({
        code: 'CATEGORY_INACTIVE',
        message: `Category ${categoryId} is inactive`,
        field: 'categoryId',
      });
    }
  }

  // createdBy = id of the logged-in user, passed in by ProductsController
  async create(dto: CreateProductDto, createdBy: bigint) {
    await this.assertCategoryUsable(dto.categoryId);
    try {
      const product = await this.prisma.product.create({
        data: {
          sku: dto.sku,
          name: dto.name,
          categoryId: dto.categoryId,
          purchasePrice: dto.purchasePrice.toFixed(2),
          sellingPrice: dto.sellingPrice.toFixed(2),
          minStock: dto.minStock,
          createdBy,
        },
      });
      // only Administrator and Store Staff can call POST (@Roles in the controller), so the cost is shown
      return this.toResponse(product, true);
    } catch (e) {
      this.rethrowIfSkuTaken(e);
    }
  }

  // GET /api/products (IMS-12 | FR-PRD-06): the catalog list, 20 per page by default.
  // Every value from the query string reaches the database as a bound parameter through Prisma, never
  // as SQL text (NFR-SEC-02). Read by all roles, like GET /products/:id.
  // role = role name of the logged-in user, passed in by ProductsController
  async findAll(query: ListProductsQueryDto, role: string) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    // BA decision on IMS-12: active by default. Sales Staff always gets active products only: a status
    // other than active from Sales Staff is ignored (no error)
    const status = ROLES_THAT_SEE_INACTIVE.includes(role) ? (query.status ?? 'active') : 'active';
    // LIKE treats % and _ as wildcards and \ as the escape character. Escape them, so a search for
    // "50%" finds "50%" and not every product. Same rule as the suppliers list
    const searchTerm = query.q?.trim().replace(/[\\%_]/g, (character) => `\\${character}`);

    const where: Prisma.ProductWhereInput = {
      ...(status === 'active' && { isActive: true }),
      ...(status === 'inactive' && { isActive: false }),
      ...(query.categoryId !== undefined && { categoryId: query.categoryId }),
      // BR-10, decision Q6: low = stock strictly below the threshold (stock_qty < min_stock),
      // the same condition as the partial index products_low_stock
      ...(query.lowStock === true && { stockQty: { lt: this.prisma.product.fields.minStock } }),
      ...(query.lowStock === false && { stockQty: { gte: this.prisma.product.fields.minStock } }),
      ...(searchTerm && {
        OR: [
          { name: { contains: searchTerm, mode: 'insensitive' as const } },
          { sku: { contains: searchTerm, mode: 'insensitive' as const } },
        ],
      }),
    };

    // id last, so rows with the same name, SKU or stock keep one fixed order and paging never shows
    // a product twice or skips one
    const sortField = PRODUCT_SORT_FIELDS[query.sort ?? 'name'];
    const order = query.order ?? 'asc';

    // page and count in one transaction and one round trip, as in the suppliers list. Under READ
    // COMMITTED a product saved between the two statements can still make total differ by one
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        include: { category: { select: { name: true } } },
        orderBy: [{ [sortField]: order }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.product.count({ where }),
    ]);

    const showCost = ROLES_THAT_SEE_COST.includes(role);
    return {
      items: rows.map((p) => ({
        ...this.toResponse(p, showCost),
        categoryName: p.category.name,
        // BR-10: the list shows a low-stock marker
        lowStock: p.stockQty < p.minStock,
      })),
      page,
      pageSize,
      total,
    };
  }

  // GET /api/products/:id. role = role name of the logged-in user: Sales Staff gets no purchasePrice
  // (BA decision on IMS-12). Product data only: the last 10 movements (FR-PRD-07) belong to IMS-27
  async findOne(id: number, role: string) {
    const product = await this.prisma.product.findUnique({ where: { id: BigInt(id) } });
    if (!product) {
      throw new NotFoundException(`Product ${id} not found`);
    }
    return this.toResponse(product, ROLES_THAT_SEE_COST.includes(role));
  }

  // PATCH covers three requirements:
  // - FR-PRD-02: the SKU is fixed once the product has any stock movement (422 SKU_LOCKED).
  //   The database trigger products_sku_locked enforces the same rule as a second layer
  // - FR-PRD-04: a price change touches only this row. Purchase order lines and invoice lines keep
  //   their own unit_cost / unit_price, so old documents never change
  // - FR-PRD-05: isActive=false deactivates. There is no DELETE (BR-14); inactive products are
  //   refused in new invoices and orders by those modules (BR-11), not here
  // changedBy = id of the logged-in user, passed in by ProductsController (written to the audit row)
  async update(id: number, dto: UpdateProductDto, changedBy: bigint) {
    // An empty body (or one with only unknown fields, which the ValidationPipe strips) changes
    // nothing: 400, the same as the suppliers API
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException('At least one field must be provided');
    }

    const existing = await this.prisma.product.findUnique({ where: { id: BigInt(id) } });
    if (!existing) {
      throw new NotFoundException(`Product ${id} not found`);
    }

    if (dto.sku !== undefined && dto.sku !== existing.sku) {
      const movements = await this.prisma.stockMovement.count({
        where: { productId: existing.id },
      });
      if (movements > 0) {
        throw this.skuLocked();
      }
    }
    // Check the category when it changes, and also on reactivation (inactive -> active) with the
    // category the product will have. An edit that keeps an inactive category is still allowed
    const categoryChanges = dto.categoryId !== undefined && dto.categoryId !== existing.categoryId;
    const reactivating = dto.isActive === true && !existing.isActive;
    if (categoryChanges || reactivating) {
      await this.assertCategoryUsable(dto.categoryId ?? existing.categoryId);
    }

    const newPurchase = dto.purchasePrice?.toFixed(2);
    const newSelling = dto.sellingPrice?.toFixed(2);

    try {
      // One transaction: if the audit insert fails, the price update is rolled back too
      const product = await this.prisma.$transaction(async (tx) => {
        // Lock the row, then read the prices again inside the transaction. A second edit of the same
        // product waits here until the first one commits, so "before" is always the real previous
        // price and no change is missed
        await tx.$queryRaw`SELECT id FROM products WHERE id = ${existing.id} FOR UPDATE`;
        const current = await tx.product.findUnique({ where: { id: existing.id } });
        if (!current) {
          throw new NotFoundException(`Product ${id} not found`);
        }

        // FR-AUD-01 (IMS-10.1): only a real price change is audited. Editing other fields, or
        // sending the same price again, writes no row
        const priceChanged =
          (newPurchase !== undefined && newPurchase !== current.purchasePrice.toFixed(2)) ||
          (newSelling !== undefined && newSelling !== current.sellingPrice.toFixed(2));

        const updated = await tx.product.update({
          where: { id: existing.id },
          data: {
            sku: dto.sku,
            name: dto.name,
            categoryId: dto.categoryId,
            purchasePrice: newPurchase,
            sellingPrice: newSelling,
            minStock: dto.minStock,
            isActive: dto.isActive,
          },
        });
        if (priceChanged) {
          await writeAudit(tx, {
            entity: 'products',
            entityId: existing.id,
            action: 'PRICE_CHANGE',
            userId: changedBy,
            before: {
              purchase_price: current.purchasePrice.toFixed(2),
              selling_price: current.sellingPrice.toFixed(2),
            },
            after: {
              purchase_price: updated.purchasePrice.toFixed(2),
              selling_price: updated.sellingPrice.toFixed(2),
            },
          });
        }
        return updated;
      });
      // only Administrator and Store Staff can call PATCH (@Roles in the controller), so the cost is shown
      return this.toResponse(product, true);
    } catch (e) {
      // the row can be deleted between findUnique and update: answer 404, not 500
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException(`Product ${id} not found`);
      }
      // a movement can be written between our count and the update: the trigger then refuses
      if (e instanceof Error && e.message.includes('SKU is locked')) {
        throw this.skuLocked();
      }
      this.rethrowIfSkuTaken(e);
    }
  }
}
