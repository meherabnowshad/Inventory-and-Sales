import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, Product } from '@prisma/client';
import { ProductsService } from './products.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../auth/constants/roles';

// Logic of ProductsService with a fake Prisma, so no database is needed (IMS-10)
// The same rules are also tried against the real database in test/products.e2e.spec.ts
describe('ProductsService (IMS-10 | FR-PRD-01 to FR-PRD-05)', () => {
  let service: ProductsService;
  let prisma: {
    product: {
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    category: { findUnique: ReturnType<typeof vi.fn> };
    stockMovement: { count: ReturnType<typeof vi.fn> };
    auditLog: { create: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
    $queryRaw: ReturnType<typeof vi.fn>;
  };

  const ACTOR = 7n; // the logged-in user who edits

  const row = (overrides: Partial<Product> = {}): Product => ({
    id: 41n,
    sku: 'KB-K120',
    name: 'Logitech K120 Keyboard',
    categoryId: 1,
    purchasePrice: new Prisma.Decimal('700.00'),
    sellingPrice: new Prisma.Decimal('950.00'),
    minStock: 10,
    stockQty: 47,
    isActive: true,
    createdAt: new Date('2026-11-05T00:00:00Z'),
    updatedAt: new Date('2026-11-05T00:00:00Z'),
    createdBy: 3n,
    ...overrides,
  });

  const createDto = {
    sku: 'KB-K120',
    name: 'Logitech K120 Keyboard',
    categoryId: 1,
    purchasePrice: 700,
    sellingPrice: 950,
    minStock: 10,
  };

  const prismaError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError('boom', { code, clientVersion: 'test' });

  const rejection = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (e) {
      return e as { getStatus?: () => number; getResponse?: () => Record<string, unknown> };
    }
    throw new Error('expected the call to fail');
  };

  beforeEach(() => {
    prisma = {
      product: {
        create: vi.fn().mockImplementation(({ data }) =>
          Promise.resolve(
            row({
              sku: data.sku,
              name: data.name,
              categoryId: data.categoryId,
              purchasePrice: new Prisma.Decimal(data.purchasePrice),
              sellingPrice: new Prisma.Decimal(data.sellingPrice),
              minStock: data.minStock,
              stockQty: 0,
            }),
          ),
        ),
        findUnique: vi.fn().mockResolvedValue(row()),
        update: vi.fn().mockImplementation(({ data }) =>
          Promise.resolve(
            row({
              ...(data.sellingPrice !== undefined && {
                sellingPrice: new Prisma.Decimal(data.sellingPrice),
              }),
              ...(data.purchasePrice !== undefined && {
                purchasePrice: new Prisma.Decimal(data.purchasePrice),
              }),
              ...(data.isActive !== undefined && { isActive: data.isActive }),
            }),
          ),
        ),
      },
      category: { findUnique: vi.fn().mockResolvedValue({ id: 1, isActive: true }) },
      stockMovement: { count: vi.fn().mockResolvedValue(0) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      // the fake transaction runs the callback with the same fake client
      $transaction: vi.fn().mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma)),
      $queryRaw: vi.fn().mockResolvedValue([]), // the row lock (SELECT ... FOR UPDATE)
    };
    service = new ProductsService(prisma as unknown as PrismaService);
  });

  describe('create (FR-PRD-01, FR-PRD-02, FR-PRD-03)', () => {
    it('saves the product with prices as 2-decimal strings and the logged-in user as creator', async () => {
      await service.create({ ...createDto, sellingPrice: 950.5 }, 7n);

      expect(prisma.product.create).toHaveBeenCalledWith({
        data: {
          sku: 'KB-K120',
          name: 'Logitech K120 Keyboard',
          categoryId: 1,
          purchasePrice: '700.00',
          sellingPrice: '950.50',
          minStock: 10,
          createdBy: 7n,
        },
      });
    });

    it('answers with plain JSON values: numeric id, price strings, no createdBy, no warning', async () => {
      const res = await service.create(createDto, 7n);

      expect(res).toMatchObject({
        id: 41,
        sku: 'KB-K120',
        categoryId: 1,
        purchasePrice: '700.00',
        sellingPrice: '950.00',
        minStock: 10,
        stockQty: 0,
        isActive: true,
        warnings: [],
      });
      expect(res).not.toHaveProperty('createdBy');
      expect(() => JSON.stringify(res)).not.toThrow(); // a BigInt would throw here
    });

    it('saves with a warning when the selling price is below the purchase price', async () => {
      const res = await service.create({ ...createDto, purchasePrice: 700, sellingPrice: 650 }, 7n);

      expect(prisma.product.create).toHaveBeenCalled(); // a warning never blocks the save
      expect(res!.warnings).toEqual([
        { code: 'SELLING_BELOW_PURCHASE', message: 'Selling price is below purchase price' },
      ]);
    });

    it.each([
      ['equal to', 700],
      ['above', 701],
    ])(
      'gives no warning when the selling price is %s the purchase price',
      async (_label, selling) => {
        const res = await service.create({ ...createDto, sellingPrice: selling }, 7n);
        expect(res!.warnings).toEqual([]);
      },
    );

    it('rejects a category that does not exist with 422 CATEGORY_NOT_FOUND, and saves nothing', async () => {
      prisma.category.findUnique.mockResolvedValue(null);

      const err = await rejection(service.create(createDto, 7n));
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      expect(err.getResponse!()).toMatchObject({ code: 'CATEGORY_NOT_FOUND', field: 'categoryId' });
      expect(prisma.product.create).not.toHaveBeenCalled();
    });

    it('rejects an inactive category with 422 CATEGORY_INACTIVE (BR-11), and saves nothing', async () => {
      prisma.category.findUnique.mockResolvedValue({ id: 1, isActive: false });

      const err = await rejection(service.create(createDto, 7n));
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      expect(err.getResponse!()).toMatchObject({ code: 'CATEGORY_INACTIVE' });
      expect(prisma.product.create).not.toHaveBeenCalled();
    });

    it('turns a unique violation (P2002) into 409 SKU_TAKEN', async () => {
      prisma.product.create.mockRejectedValue(prismaError('P2002'));

      const err = await rejection(service.create(createDto, 7n));
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse!()).toMatchObject({ code: 'SKU_TAKEN' });
    });

    it('lets any other database error pass, so it ends as a 500 and is not hidden as SKU_TAKEN', async () => {
      const failure = new Error('connection lost');
      prisma.product.create.mockRejectedValue(failure);

      await expect(service.create(createDto, 7n)).rejects.toBe(failure);
    });
  });

  // IMS-12 | FR-PRD-06: the catalog list. Checks the query built for Prisma; test/products-list.e2e.spec.ts
  // runs the same cases against the real database
  describe('findAll (IMS-12 | FR-PRD-06)', () => {
    let findMany: ReturnType<typeof vi.fn>;
    let count: ReturnType<typeof vi.fn>;
    // stand-in for prisma.product.fields.minStock, the column reference used by the low-stock filter
    const MIN_STOCK_REF = { name: 'minStock', modelName: 'Product' };

    const listRow = (overrides: Partial<Product> = {}) => ({
      ...row(overrides),
      category: { name: 'Keyboards' },
    });

    // the arguments of the one findMany call
    const findArgs = () => findMany.mock.calls[0][0];

    beforeEach(() => {
      findMany = vi.fn().mockResolvedValue([listRow()]);
      count = vi.fn().mockResolvedValue(1);
      Object.assign(prisma.product, { findMany, count, fields: { minStock: MIN_STOCK_REF } });
      // array form of $transaction: run the queries and return their results in order
      prisma.$transaction.mockImplementation((arg: unknown) =>
        Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => unknown)(prisma),
      );
    });

    // an Administrator by default; status 'all' so the filters below are checked on their own
    const list = (query: Record<string, unknown> = {}, role: string = UserRole.Administrator) =>
      service.findAll(
        { status: 'all', sort: 'name', order: 'asc', page: 1, pageSize: 20, ...query },
        role,
      );

    it('with status=all and no filter: every product, sorted by name then id, first 20', async () => {
      await list();
      expect(findArgs()).toMatchObject({
        where: {},
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 0,
        take: 20,
      });
      expect(count).toHaveBeenCalledWith({ where: {} });
    });

    it('answers { items, page, pageSize, total }, with the category name and the low-stock marker', async () => {
      count.mockResolvedValue(57);
      const result = await list({ page: 2 });

      expect(result).toMatchObject({ page: 2, pageSize: 20, total: 57 });
      expect(result).not.toHaveProperty('size');
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        id: 41,
        sku: 'KB-K120',
        categoryId: 1,
        categoryName: 'Keyboards',
        purchasePrice: '700.00',
        sellingPrice: '950.00',
        stockQty: 47,
        minStock: 10,
        isActive: true,
        lowStock: false,
      });
    });

    it('never sends createdBy or the raw category object to the client', async () => {
      const [item] = (await list()).items;
      expect(item).not.toHaveProperty('createdBy');
      expect(item).not.toHaveProperty('category');
    });

    it.each([
      [9, 10, true], // below the threshold
      [10, 10, false], // at the threshold is not low (BR-10, decision Q6: strictly below)
      [11, 10, false],
      [0, 0, false], // no threshold set: never low
      [0, 1, true],
    ])(
      'lowStock marker: stock %i with threshold %i -> %s',
      async (stockQty, minStock, expected) => {
        findMany.mockResolvedValue([listRow({ stockQty, minStock })]);
        expect((await list()).items[0].lowStock).toBe(expected);
      },
    );

    it('searches name OR SKU, case ignored, with the trimmed term', async () => {
      await list({ q: '  k120 ' });
      expect(findArgs().where).toEqual({
        OR: [
          { name: { contains: 'k120', mode: 'insensitive' } },
          { sku: { contains: 'k120', mode: 'insensitive' } },
        ],
      });
    });

    it('treats %, _ and \\ in the search as plain characters, not LIKE wildcards', async () => {
      await list({ q: '50%_off\\x' });
      expect(findArgs().where.OR[0].name.contains).toBe('50\\%\\_off\\\\x');
      expect(findArgs().where.OR[1].sku.contains).toBe('50\\%\\_off\\\\x');
    });

    it('ignores a search that is empty or only spaces', async () => {
      await list({ q: '   ' });
      expect(findArgs().where).toEqual({});
    });

    it.each([
      ['active', { isActive: true }],
      ['inactive', { isActive: false }],
      ['all', {}],
    ])('status=%s filters with %j', async (status, where) => {
      await list({ status });
      expect(findArgs().where).toEqual(where);
    });

    it('filters by category', async () => {
      await list({ categoryId: 3 });
      expect(findArgs().where).toEqual({ categoryId: 3 });
    });

    it('lowStock=true compares stock with the threshold column: stock_qty < min_stock', async () => {
      await list({ lowStock: true });
      expect(findArgs().where).toEqual({ stockQty: { lt: MIN_STOCK_REF } });
    });

    it('lowStock=false keeps only products at or above the threshold', async () => {
      await list({ lowStock: false });
      expect(findArgs().where).toEqual({ stockQty: { gte: MIN_STOCK_REF } });
    });

    it('combines every filter with AND, and the same where is used for the count', async () => {
      await list({ q: 'k1', status: 'active', categoryId: 3, lowStock: true });
      const where = {
        isActive: true,
        categoryId: 3,
        stockQty: { lt: MIN_STOCK_REF },
        OR: [
          { name: { contains: 'k1', mode: 'insensitive' } },
          { sku: { contains: 'k1', mode: 'insensitive' } },
        ],
      };
      expect(findArgs().where).toEqual(where);
      expect(count).toHaveBeenCalledWith({ where });
    });

    it.each([
      ['name', 'asc', { name: 'asc' }],
      ['sku', 'desc', { sku: 'desc' }],
      ['stock', 'asc', { stockQty: 'asc' }],
      ['stock', 'desc', { stockQty: 'desc' }],
    ])('sort=%s order=%s orders by %j, then id', async (sort, order, first) => {
      await list({ sort, order });
      expect(findArgs().orderBy).toEqual([first, { id: 'asc' }]);
    });

    it('turns page and pageSize into skip and take', async () => {
      await list({ page: 3, pageSize: 5 });
      expect(findArgs()).toMatchObject({ skip: 10, take: 5 });
    });

    it('uses active products, page 1, pageSize 20 and name order when the values are missing', async () => {
      await service.findAll({} as never, UserRole.Administrator);
      expect(findArgs()).toMatchObject({
        where: { isActive: true },
        skip: 0,
        take: 20,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
    });

    it('a page past the end is an empty list, not an error, and still reports the total', async () => {
      findMany.mockResolvedValue([]);
      count.mockResolvedValue(3);
      expect(await list({ page: 9 })).toEqual({ items: [], page: 9, pageSize: 20, total: 3 });
    });

    it('runs the page and the count in one transaction', async () => {
      await list();
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(Array.isArray(prisma.$transaction.mock.calls[0][0])).toBe(true);
    });

    it('keeps the below-cost warning on each item, as on GET /products/:id (FR-PRD-03)', async () => {
      findMany.mockResolvedValue([listRow({ sellingPrice: new Prisma.Decimal('600.00') })]);
      expect((await list()).items[0].warnings).toEqual([
        { code: 'SELLING_BELOW_PURCHASE', message: 'Selling price is below purchase price' },
      ]);
    });

    // BA decision on IMS-12: status=inactive and status=all are for Administrator and Store Staff;
    // Sales Staff always gets active products, and any other status is ignored (no error)
    describe('status by role', () => {
      it.each([UserRole.Administrator, UserRole.StoreStaff])(
        '%s may list inactive products and all products',
        async (role) => {
          await list({ status: 'inactive' }, role);
          expect(findArgs().where).toEqual({ isActive: false });
          findMany.mockClear();
          await list({ status: 'all' }, role);
          expect(findArgs().where).toEqual({});
        },
      );

      it.each(['active', 'inactive', 'all'])(
        'Sales Staff with status=%s still gets active products only, without an error',
        async (status) => {
          await list({ status }, UserRole.SalesStaff);
          expect(findArgs().where).toEqual({ isActive: true });
          expect(count).toHaveBeenCalledWith({ where: { isActive: true } });
        },
      );

      it('a role the service does not know is treated like Sales Staff: active only', async () => {
        await list({ status: 'all' }, 'Auditor');
        expect(findArgs().where).toEqual({ isActive: true });
      });
    });

    // BA decision on IMS-12: Sales Staff must not see the purchase price; the field is left out, not null
    describe('purchase price by role', () => {
      const belowCost = () =>
        findMany.mockResolvedValue([listRow({ sellingPrice: new Prisma.Decimal('600.00') })]);

      it.each([UserRole.Administrator, UserRole.StoreStaff])(
        '%s sees purchasePrice and the below-cost warning',
        async (role) => {
          belowCost();
          const [item] = (await list({}, role)).items;
          expect(item.purchasePrice).toBe('700.00');
          expect(item.warnings).toHaveLength(1);
        },
      );

      it('Sales Staff gets no purchasePrice key at all, and no below-cost warning that would hint at it', async () => {
        belowCost();
        const [item] = (await list({}, UserRole.SalesStaff)).items;
        expect(item).not.toHaveProperty('purchasePrice');
        expect(item).not.toHaveProperty('warnings');
        expect(item).toMatchObject({ sku: 'KB-K120', sellingPrice: '600.00', stockQty: 47 });
      });

      it('a role the service does not know sees no purchasePrice either (allow-list)', async () => {
        const [item] = (await list({}, 'Auditor')).items;
        expect(item).not.toHaveProperty('purchasePrice');
      });
    });
  });

  describe('findOne', () => {
    it('returns the product', async () => {
      const res = await service.findOne(41, UserRole.Administrator);
      expect(prisma.product.findUnique).toHaveBeenCalledWith({ where: { id: 41n } });
      expect(res.sku).toBe('KB-K120');
    });

    it('answers 404 when it does not exist', async () => {
      prisma.product.findUnique.mockResolvedValue(null);
      await expect(service.findOne(999, UserRole.Administrator)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    // BA decision on IMS-12: the same rule as the list
    it.each([UserRole.Administrator, UserRole.StoreStaff])(
      '%s sees purchasePrice',
      async (role) => {
        expect(await service.findOne(41, role)).toMatchObject({ purchasePrice: '700.00' });
      },
    );

    it('Sales Staff gets no purchasePrice key and no below-cost warning', async () => {
      prisma.product.findUnique.mockResolvedValue(
        row({ sellingPrice: new Prisma.Decimal('600.00') }),
      );
      const res = await service.findOne(41, UserRole.SalesStaff);
      expect(res).not.toHaveProperty('purchasePrice');
      expect(res).not.toHaveProperty('warnings');
      expect(res).toMatchObject({ sku: 'KB-K120', sellingPrice: '600.00' });
    });

    it('an inactive product can still be opened by id, also by Sales Staff (product data only)', async () => {
      prisma.product.findUnique.mockResolvedValue(row({ isActive: false }));
      expect(await service.findOne(41, UserRole.SalesStaff)).toMatchObject({ isActive: false });
    });
  });

  describe('update (FR-PRD-02, FR-PRD-03, FR-PRD-04, FR-PRD-05)', () => {
    it.each([{}, { sku: undefined, name: undefined }])(
      'answers 400 for an empty body %j, before reading the product',
      async (dto) => {
        await expect(service.update(41, dto, ACTOR)).rejects.toThrow(
          new BadRequestException('At least one field must be provided'),
        );
        expect(prisma.product.findUnique).not.toHaveBeenCalled();
        expect(prisma.product.update).not.toHaveBeenCalled();
      },
    );

    it('answers 404 when the product does not exist, and changes nothing', async () => {
      prisma.product.findUnique.mockResolvedValue(null);

      await expect(service.update(999, { name: 'x' }, ACTOR)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.product.update).not.toHaveBeenCalled();
    });

    it('sends only the fields that were given; prices go as 2-decimal strings', async () => {
      await service.update(41, { sellingPrice: 990 }, ACTOR);

      expect(prisma.product.update).toHaveBeenCalledWith({
        where: { id: 41n },
        data: {
          sku: undefined,
          name: undefined,
          categoryId: undefined,
          purchasePrice: undefined,
          sellingPrice: '990.00',
          minStock: undefined,
          isActive: undefined,
        },
      });
    });

    describe('SKU lock (FR-PRD-02)', () => {
      it('rejects a SKU change with 422 SKU_LOCKED once the product has a stock movement', async () => {
        prisma.stockMovement.count.mockResolvedValue(3);

        const err = await rejection(service.update(41, { sku: 'KB-K121' }, ACTOR));
        expect(err).toBeInstanceOf(UnprocessableEntityException);
        expect(err.getResponse!()).toMatchObject({ code: 'SKU_LOCKED' });
        expect(prisma.stockMovement.count).toHaveBeenCalledWith({ where: { productId: 41n } });
        expect(prisma.product.update).not.toHaveBeenCalled();
      });

      it('also locks a change of letter case only, as the database trigger does', async () => {
        prisma.stockMovement.count.mockResolvedValue(1);

        const err = await rejection(service.update(41, { sku: 'kb-k120' }, ACTOR));
        expect(err.getResponse!()).toMatchObject({ code: 'SKU_LOCKED' });
      });

      it('allows a SKU change while the product has no stock movement', async () => {
        prisma.stockMovement.count.mockResolvedValue(0);

        await service.update(41, { sku: 'KB-K121' }, ACTOR);
        expect(prisma.product.update).toHaveBeenCalled();
      });

      it('does not even look at movements when the SKU is not changed', async () => {
        await service.update(41, { sku: 'KB-K120', name: 'Renamed' }, ACTOR);
        await service.update(41, { name: 'Renamed' }, ACTOR);

        expect(prisma.stockMovement.count).not.toHaveBeenCalled();
        expect(prisma.product.update).toHaveBeenCalledTimes(2);
      });

      it('answers SKU_LOCKED when a movement appears between the check and the update (database trigger)', async () => {
        prisma.product.update.mockRejectedValue(
          new Error('SKU is locked after the first stock movement (BR-12)'),
        );

        const err = await rejection(service.update(41, { sku: 'KB-K121' }, ACTOR));
        expect(err).toBeInstanceOf(UnprocessableEntityException);
        expect(err.getResponse!()).toMatchObject({ code: 'SKU_LOCKED' });
      });
    });

    it('turns a unique violation (P2002) into 409 SKU_TAKEN', async () => {
      prisma.product.update.mockRejectedValue(prismaError('P2002'));

      const err = await rejection(service.update(41, { sku: 'KB-K121' }, ACTOR));
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse!()).toMatchObject({ code: 'SKU_TAKEN' });
    });

    it('answers 404, not 500, when the row is deleted between the lookup and the update (P2025)', async () => {
      prisma.product.update.mockRejectedValue(prismaError('P2025'));
      await expect(service.update(41, { name: 'x' }, ACTOR)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('lets any other database error pass', async () => {
      const failure = new Error('connection lost');
      prisma.product.update.mockRejectedValue(failure);
      await expect(service.update(41, { name: 'x' }, ACTOR)).rejects.toBe(failure);
    });

    describe('category (BR-11)', () => {
      it('checks the new category when it changes: inactive gives 422 CATEGORY_INACTIVE', async () => {
        prisma.category.findUnique.mockResolvedValue({ id: 2, isActive: false });

        const err = await rejection(service.update(41, { categoryId: 2 }, ACTOR));
        expect(err.getResponse!()).toMatchObject({ code: 'CATEGORY_INACTIVE' });
        expect(prisma.product.update).not.toHaveBeenCalled();
      });

      it('does not check the category when it is unchanged: a product keeps an inactive category', async () => {
        prisma.category.findUnique.mockResolvedValue({ id: 1, isActive: false });

        await service.update(41, { categoryId: 1, name: 'Renamed' }, ACTOR);
        expect(prisma.category.findUnique).not.toHaveBeenCalled();
        expect(prisma.product.update).toHaveBeenCalled();
      });
    });

    describe('price warning (FR-PRD-03)', () => {
      it('warns when the new selling price is below the stored purchase price', async () => {
        const res = await service.update(41, { sellingPrice: 600 }, ACTOR); // stored purchase price is 700
        expect(res!.warnings).toHaveLength(1);
        expect(res!.warnings[0].code).toBe('SELLING_BELOW_PURCHASE');
      });

      it('warns when the new purchase price rises above the stored selling price', async () => {
        const res = await service.update(41, { purchasePrice: 1000 }, ACTOR); // stored selling price is 950
        expect(res!.warnings).toHaveLength(1);
      });

      it('gives no warning when the prices are fine', async () => {
        const res = await service.update(41, { sellingPrice: 990 }, ACTOR);
        expect(res!.warnings).toEqual([]);
      });
    });

    describe('price change audit (FR-AUD-01, IMS-10.1)', () => {
      it('writes one PRICE_CHANGE row with user, entity and both prices before and after', async () => {
        await service.update(41, { sellingPrice: 990 }, ACTOR); // stored: purchase 700.00, selling 950.00

        expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
        expect(prisma.auditLog.create).toHaveBeenCalledWith({
          data: {
            entity: 'products',
            entityId: 41n,
            action: 'PRICE_CHANGE',
            userId: ACTOR,
            beforeJson: { purchase_price: '700.00', selling_price: '950.00' },
            afterJson: { purchase_price: '700.00', selling_price: '990.00' },
          },
        });
      });

      it('writes one row when the purchase price changes', async () => {
        await service.update(41, { purchasePrice: 650 }, ACTOR);
        expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
      });

      it('writes one row, not two, when both prices change together', async () => {
        await service.update(41, { purchasePrice: 650, sellingPrice: 990 }, ACTOR);
        expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
      });

      it('writes no row when only other fields change', async () => {
        await service.update(41, { name: 'Renamed', minStock: 3 }, ACTOR);
        expect(prisma.auditLog.create).not.toHaveBeenCalled();
      });

      it('writes no row when the same price is sent again (950 and 950.00 are equal)', async () => {
        await service.update(41, { sellingPrice: 950, purchasePrice: 700 }, ACTOR);
        expect(prisma.auditLog.create).not.toHaveBeenCalled();
      });

      it('writes no row for deactivate or reactivate', async () => {
        await service.update(41, { isActive: false }, ACTOR);
        expect(prisma.auditLog.create).not.toHaveBeenCalled();
      });

      it('runs the update and the audit insert inside one transaction', async () => {
        await service.update(41, { sellingPrice: 990 }, ACTOR);
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      });

      it('locks the row and takes "before" from the read inside the transaction, not the first read', async () => {
        // first read (outside): 950.00; by the time the lock is held another edit has made it 990.00
        prisma.product.findUnique
          .mockResolvedValueOnce(row())
          .mockResolvedValueOnce(row({ sellingPrice: new Prisma.Decimal('990.00') }));

        await service.update(41, { sellingPrice: 1000 }, ACTOR);

        expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
        expect(prisma.auditLog.create.mock.calls[0][0].data.beforeJson).toEqual({
          purchase_price: '700.00',
          selling_price: '990.00',
        });
      });

      it('writes no row when another edit already set the same price before the lock was held', async () => {
        prisma.product.findUnique
          .mockResolvedValueOnce(row()) // 950.00 outside
          .mockResolvedValueOnce(row({ sellingPrice: new Prisma.Decimal('990.00') })); // 990.00 inside

        await service.update(41, { sellingPrice: 990 }, ACTOR);
        expect(prisma.auditLog.create).not.toHaveBeenCalled();
      });

      it('answers 404 when the product is gone by the time the lock is held', async () => {
        prisma.product.findUnique.mockResolvedValueOnce(row()).mockResolvedValueOnce(null);
        await expect(service.update(41, { sellingPrice: 990 }, ACTOR)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(prisma.product.update).not.toHaveBeenCalled();
      });

      it('fails the whole update when the audit insert fails (the real transaction then rolls back)', async () => {
        const failure = new Error('audit insert failed');
        prisma.auditLog.create.mockRejectedValue(failure);
        await expect(service.update(41, { sellingPrice: 990 }, ACTOR)).rejects.toBe(failure);
      });

      it('does not write a row when the update itself is refused (422 SKU_LOCKED)', async () => {
        prisma.stockMovement.count.mockResolvedValue(2);
        await rejection(service.update(41, { sku: 'KB-K121', sellingPrice: 990 }, ACTOR));
        expect(prisma.auditLog.create).not.toHaveBeenCalled();
      });
    });

    describe('deactivate and reactivate (FR-PRD-05, BR-14)', () => {
      it('passes isActive=false through, also for a product that has stock and history', async () => {
        prisma.stockMovement.count.mockResolvedValue(5); // history exists
        const res = await service.update(41, { isActive: false }, ACTOR);

        expect(prisma.product.update.mock.calls[0][0].data.isActive).toBe(false);
        expect(res!.isActive).toBe(false);
        expect(res!.stockQty).toBe(47); // stock is kept
      });

      it('passes isActive=true through to reactivate', async () => {
        prisma.product.findUnique.mockResolvedValue(row({ isActive: false }));
        const res = await service.update(41, { isActive: true }, ACTOR);

        expect(prisma.product.update.mock.calls[0][0].data.isActive).toBe(true);
        expect(res!.isActive).toBe(true);
      });

      it('refuses reactivation when the product category is inactive: 422 CATEGORY_INACTIVE', async () => {
        prisma.product.findUnique.mockResolvedValue(row({ isActive: false }));
        prisma.category.findUnique.mockResolvedValue({ id: 1, isActive: false });

        const err = await rejection(service.update(41, { isActive: true }, ACTOR));
        expect(err.getResponse!()).toMatchObject({ code: 'CATEGORY_INACTIVE' });
        expect(prisma.product.update).not.toHaveBeenCalled();
      });

      it('lets reactivation move the product to an active category in the same request', async () => {
        prisma.product.findUnique.mockResolvedValue(row({ isActive: false }));
        prisma.category.findUnique.mockResolvedValue({ id: 2, isActive: true });

        await service.update(41, { isActive: true, categoryId: 2 }, ACTOR);
        expect(prisma.category.findUnique).toHaveBeenCalledWith({ where: { id: 2 } });
        expect(prisma.product.update).toHaveBeenCalled();
      });

      it('lets an inactive product be edited, even when its category is inactive', async () => {
        prisma.category.findUnique.mockResolvedValue({ id: 1, isActive: false });
        prisma.product.findUnique.mockResolvedValue(row({ isActive: false }));
        await expect(service.update(41, { name: 'Renamed' }, ACTOR)).resolves.toBeDefined();
      });

      it('has no way to delete a product: the service offers no remove method (BR-14)', () => {
        expect((service as unknown as Record<string, unknown>).remove).toBeUndefined();
        expect(prisma.product).not.toHaveProperty('delete');
      });
    });
  });
});
