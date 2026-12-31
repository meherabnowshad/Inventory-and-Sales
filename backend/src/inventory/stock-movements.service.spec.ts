import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service';
import { StockMovementsService } from './stock-movements.service';

const makeRow = (overrides: Record<string, unknown> = {}) => ({
  id: 10n,
  productId: 5n,
  type: 'RECEIPT',
  quantity: 20,
  stockBefore: 0,
  stockAfter: 20,
  refType: 'PURCHASE_ORDER',
  refId: 99n,
  reason: null,
  note: null,
  userId: 3n,
  createdAt: new Date('2026-12-30T18:00:00.000Z'),
  product: { name: 'Logitech K120', sku: 'KB-K120' },
  user: { name: 'Sadia Admin' },
  ...overrides,
});

describe('StockMovementsService (IMS-27)', () => {
  let service: StockMovementsService;
  let prisma: {
    $transaction: ReturnType<typeof vi.fn>;
    stockMovement: {
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
      aggregate: ReturnType<typeof vi.fn>;
    };
    product: {
      findUnique: ReturnType<typeof vi.fn>;
    };
  };

  beforeEach(() => {
    prisma = {
      $transaction: vi.fn((queries: unknown[]) => Promise.all(queries)),
      stockMovement: {
        findMany: vi.fn().mockResolvedValue([makeRow()]),
        count: vi.fn().mockResolvedValue(1),
        aggregate: vi.fn().mockResolvedValue({ _sum: { quantity: 20 } }),
      },
      product: {
        findUnique: vi.fn().mockResolvedValue({ id: 5n, stockQty: 20 }),
      },
    };
    service = new StockMovementsService(prisma as unknown as PrismaService);
  });

  it('returns enriched ledger rows sorted newest first with default pagination', async () => {
    const result = await service.listMovements({ page: 1, pageSize: 20 });

    expect(prisma.stockMovement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {},
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: 20,
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Array), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    expect(result).toEqual({
      items: [
        {
          id: 10,
          productId: 5,
          productName: 'Logitech K120',
          productSku: 'KB-K120',
          type: 'RECEIPT',
          quantity: 20,
          stockBefore: 0,
          stockAfter: 20,
          refType: 'PURCHASE_ORDER',
          refId: 99,
          reason: null,
          note: null,
          userId: 3,
          userName: 'Sadia Admin',
          createdAt: '2026-12-30T18:00:00.000Z',
        },
      ],
      page: 1,
      pageSize: 20,
      total: 1,
      filteredSum: 20,
      reconciliation: null,
    });
  });

  it('applies productId, type, userId and inclusive Asia/Dhaka date boundaries', async () => {
    prisma.stockMovement.aggregate
      .mockResolvedValueOnce({ _sum: { quantity: -3 } }) // filtered slice
      .mockResolvedValueOnce({ _sum: { quantity: 20 } }); // all-time ledger

    const result = await service.listMovements({
      productId: 5,
      type: 'SALE',
      userId: 3,
      from: '2026-12-31',
      to: '2026-12-31',
      page: 2,
      pageSize: 10,
    });

    expect(prisma.stockMovement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          productId: 5n,
          type: 'SALE',
          userId: 3n,
          createdAt: {
            gte: new Date('2026-12-30T18:00:00.000Z'), // 2026-12-31 00:00:00+06:00
            lt: new Date('2026-12-31T18:00:00.000Z'), // 2027-01-01 00:00:00+06:00
          },
        },
        skip: 10,
        take: 10,
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Array), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    expect(result.filteredSum).toBe(-3);
    expect(result.reconciliation).toEqual({
      currentStock: 20,
      ledgerSum: 20,
      isReconciled: true,
    });
  });

  it('reports isReconciled false when currentStock disagrees with ledger sum', async () => {
    prisma.product.findUnique.mockResolvedValueOnce({ id: 5n, stockQty: 18 });
    prisma.stockMovement.aggregate
      .mockResolvedValueOnce({ _sum: { quantity: 20 } })
      .mockResolvedValueOnce({ _sum: { quantity: 20 } });

    const result = await service.listMovements({ productId: 5, page: 1, pageSize: 20 });
    expect(result.reconciliation).toEqual({
      currentStock: 18,
      ledgerSum: 20,
      isReconciled: false,
    });
  });

  it('returns reconciliation null and filteredSum 0 when product does not exist', async () => {
    prisma.stockMovement.findMany.mockResolvedValueOnce([]);
    prisma.stockMovement.count.mockResolvedValueOnce(0);
    prisma.stockMovement.aggregate
      .mockResolvedValueOnce({ _sum: { quantity: null } })
      .mockResolvedValueOnce({ _sum: { quantity: null } });
    prisma.product.findUnique.mockResolvedValueOnce(null);

    const result = await service.listMovements({ productId: 999, page: 1, pageSize: 20 });
    expect(result).toMatchObject({
      items: [],
      total: 0,
      filteredSum: 0,
      reconciliation: null,
    });
  });

  it('throws 400 when from date is after to date', async () => {
    await expect(
      service.listMovements({
        from: '2026-12-31',
        to: '2026-12-01',
        page: 1,
        pageSize: 20,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
