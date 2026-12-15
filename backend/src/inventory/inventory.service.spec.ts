import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger, NotFoundException } from '@nestjs/common';
import { UserRole } from '../auth/constants/roles';
import { InventoryService } from './inventory.service';
import { ListStockQueryDto } from './dto/list-stock-query.dto';

describe('InventoryService (SEC10-1, NFR-SEC-04)', () => {
  it('does not turn a database error into a 200 answer with the raw error message', async () => {
    const prisma = {
      product: {
        findMany: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432')),
      },
    };
    const service = new InventoryService(prisma as never);

    // the error goes on to Nest's default handler (500 "Internal server error"), so the
    // database address never reaches the client
    await expect(service.getProducts()).rejects.toThrow('ECONNREFUSED');
  });

  it('returns the product list', async () => {
    const prisma = {
      product: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: BigInt(1),
            sku: 'KB-K120',
            name: 'Logitech K120 Keyboard',
            category: { name: 'Keyboards' },
            purchasePrice: { toString: () => '700' },
            sellingPrice: { toString: () => '950' },
            stockQty: 50,
            minStock: 10,
            isActive: true,
          },
        ]),
      },
    };
    const service = new InventoryService(prisma as never);

    const result = await service.getProducts();

    expect(result.success).toBe(true);
    expect(result.data).toEqual([
      expect.objectContaining({ id: '1', sku: 'KB-K120', price: '950', stock: 50 }),
    ]);
  });
});

describe('InventoryService current stock (IMS-25)', () => {
  const MIN_STOCK_REF = { name: 'minStock', modelName: 'Product' };

  const stockRow = (
    overrides: Partial<{
      id: bigint;
      sku: string;
      name: string;
      categoryId: number;
      stockQty: number;
      minStock: number;
      isActive: boolean;
    }> = {},
  ) => ({
    id: 41n,
    sku: 'KB-K120',
    name: 'Keyboard',
    categoryId: 7,
    stockQty: 4,
    minStock: 5,
    isActive: true,
    category: { name: 'Keyboards' },
    ...overrides,
  });

  const setup = (rows = [stockRow()], detail = rows[0]) => {
    const findMany = vi.fn().mockResolvedValue(rows);
    const count = vi.fn().mockResolvedValue(rows.length);
    const findUnique = vi.fn().mockResolvedValue(detail);
    const transaction = vi
      .fn()
      .mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries));
    const prisma = {
      product: { findMany, findUnique, count, fields: { minStock: MIN_STOCK_REF } },
      $transaction: transaction,
    };
    return {
      service: new InventoryService(prisma as never),
      findMany,
      findUnique,
      transaction,
    };
  };

  const list = (
    service: InventoryService,
    query: Partial<ListStockQueryDto> = {},
    role: string = UserRole.Administrator,
  ) => service.listStock({ page: 1, pageSize: 20, status: 'all', ...query }, role);

  afterEach(() => vi.restoreAllMocks());

  it.each([UserRole.Administrator, UserRole.StoreStaff])(
    '%s receives isActive and only the stock fields',
    async (role) => {
      const { service } = setup([stockRow()]);
      const result = await list(service, {}, role);

      expect(result.items[0]).toEqual({
        id: 41,
        sku: 'KB-K120',
        name: 'Keyboard',
        categoryId: 7,
        categoryName: 'Keyboards',
        stockQty: 4,
        minStock: 5,
        lowStock: true,
        isActive: true,
      });
      expect(result.items[0]).not.toHaveProperty('purchasePrice');
      expect(result.items[0]).not.toHaveProperty('sellingPrice');
      expect(result.items[0]).not.toHaveProperty('warnings');
    },
  );

  it('omits isActive for Sales Staff', async () => {
    const { service } = setup([stockRow()]);

    const result = await list(service, {}, UserRole.SalesStaff);

    expect(result.items[0]).not.toHaveProperty('isActive');
    expect(result.items[0]).not.toHaveProperty('purchasePrice');
    expect(result.items[0]).not.toHaveProperty('sellingPrice');
    expect(result.items[0]).not.toHaveProperty('warnings');
  });

  it('marks stock equal to minStock as not low and stock one below as low', async () => {
    const { service } = setup([stockRow({ stockQty: 5 }), stockRow({ id: 42n, stockQty: 4 })]);

    const result = await list(service);

    expect(result.items.map((item) => item.lowStock)).toEqual([false, true]);
  });

  it.each([
    [true, { lt: MIN_STOCK_REF }],
    [false, { gte: MIN_STOCK_REF }],
  ])('uses the minStock column comparison for lowStock=%s', async (lowStock, expected) => {
    const { service, findMany } = setup();

    await list(service, { lowStock });

    expect(findMany.mock.calls[0][0].where.stockQty).toEqual(expected);
  });

  it('passes categoryId as a database filter', async () => {
    const { service, findMany } = setup();

    await list(service, { categoryId: 12 });

    expect(findMany.mock.calls[0][0].where.categoryId).toBe(12);
  });

  it.each(['all', 'inactive'] as const)(
    'forces Sales Staff to active products when status=%s',
    async (status) => {
      const { service, findMany } = setup();

      await list(service, { status }, UserRole.SalesStaff);

      expect(findMany.mock.calls[0][0].where.isActive).toBe(true);
    },
  );

  it('clamps a negative stock quantity to zero and warns with only the product id', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service } = setup([stockRow({ stockQty: -3, minStock: 0 })]);

    const result = await list(service);

    expect(result.items[0].stockQty).toBe(0);
    expect(result.items[0].lowStock).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('41');
  });

  it('returns 404 for an unknown product and for an inactive product to Sales Staff', async () => {
    const { service, findUnique } = setup();
    findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(stockRow({ isActive: false }));

    await expect(service.getStock(99, UserRole.Administrator)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.getStock(41, UserRole.SalesStaff)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('runs the item query and count together in one transaction', async () => {
    const { service, transaction } = setup();

    const result = await list(service);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction.mock.calls[0][0]).toHaveLength(2);
    expect(result).toMatchObject({ page: 1, pageSize: 20, total: 1 });
  });
});
