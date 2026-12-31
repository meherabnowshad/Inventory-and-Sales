import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ListStockMovementsQueryDto } from './dto/list-stock-movements-query.dto';

const DHAKA_OFFSET = '+06:00';
const DAY_MS = 24 * 60 * 60 * 1000;

function dhakaStartOfDay(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000${DHAKA_OFFSET}`);
}

function dhakaStartOfNextDay(dateStr: string): Date {
  return new Date(dhakaStartOfDay(dateStr).getTime() + DAY_MS);
}

@Injectable()
export class StockMovementsService {
  constructor(private readonly prisma: PrismaService) {}

  // IMS-27 | FR-INV-01, FR-INV-03, FR-INV-04: Read-only movement ledger query.
  // Filters by product, type, user and inclusive Asia/Dhaka date range.
  // Always sorted newest first (createdAt DESC, id DESC).
  async listMovements(query: ListStockMovementsQueryDto) {
    if (query.from && query.to && query.from > query.to) {
      throw new BadRequestException('from date cannot be after to date');
    }

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    const createdAt: Prisma.DateTimeFilter = {
      ...(query.from && { gte: dhakaStartOfDay(query.from) }),
      ...(query.to && { lt: dhakaStartOfNextDay(query.to) }),
    };

    const where: Prisma.StockMovementWhereInput = {
      ...(query.productId !== undefined && { productId: BigInt(query.productId) }),
      ...(query.type !== undefined && { type: query.type }),
      ...(query.userId !== undefined && { userId: BigInt(query.userId) }),
      ...((query.from || query.to) && { createdAt }),
    };

    const productIdBigInt = query.productId !== undefined ? BigInt(query.productId) : null;

    const findRowsQuery = this.prisma.stockMovement.findMany({
      where,
      include: {
        product: { select: { name: true, sku: true } },
        user: { select: { name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    const countQuery = this.prisma.stockMovement.count({ where });
    const filteredSumQuery = this.prisma.stockMovement.aggregate({
      where,
      _sum: { quantity: true },
    });

    let rows: Awaited<typeof findRowsQuery>;
    let total: number;
    let filteredAggregate: Awaited<typeof filteredSumQuery>;
    let reconciliation: {
      currentStock: number;
      ledgerSum: number;
      isReconciled: boolean;
    } | null = null;

    if (productIdBigInt !== null) {
      const [foundRows, foundTotal, foundFiltered, product, allTimeAggregate] =
        await this.prisma.$transaction(
          [
            findRowsQuery,
            countQuery,
            filteredSumQuery,
            this.prisma.product.findUnique({
              where: { id: productIdBigInt },
              select: { id: true, stockQty: true },
            }),
            this.prisma.stockMovement.aggregate({
              where: { productId: productIdBigInt },
              _sum: { quantity: true },
            }),
          ],
          { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
        );
      rows = foundRows;
      total = foundTotal;
      filteredAggregate = foundFiltered;
      if (product) {
        const ledgerSum = allTimeAggregate._sum.quantity ?? 0;
        const currentStock = product.stockQty;
        reconciliation = {
          currentStock,
          ledgerSum,
          isReconciled: currentStock === ledgerSum,
        };
      }
    } else {
      const [foundRows, foundTotal, foundFiltered] = await this.prisma.$transaction(
        [findRowsQuery, countQuery, filteredSumQuery],
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
      rows = foundRows;
      total = foundTotal;
      filteredAggregate = foundFiltered;
    }

    const items = rows.map((row) => ({
      id: Number(row.id),
      productId: Number(row.productId),
      productName: row.product.name,
      productSku: row.product.sku,
      type: row.type,
      quantity: row.quantity,
      stockBefore: row.stockBefore,
      stockAfter: row.stockAfter,
      refType: row.refType,
      refId: Number(row.refId),
      reason: row.reason,
      note: row.note,
      userId: Number(row.userId),
      userName: row.user.name,
      createdAt: row.createdAt.toISOString(),
    }));

    return {
      items,
      page,
      pageSize,
      total,
      filteredSum: filteredAggregate._sum.quantity ?? 0,
      reconciliation,
    };
  }
}
