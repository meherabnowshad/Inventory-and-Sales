import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { UserRole } from '../src/auth/constants/roles';
import { MAX_PAGE } from '../src/inventory/dto/list-stock-query.dto';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Current stock API (IMS-25)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminUserId: bigint;
  let categoryId: number;
  let inactiveCategoryId: number;
  let ledgerCategoryId: number | undefined;
  let inactiveProductId: number;
  let ledgerProductId: number | undefined;
  let fixtureLedgerWritten = false;
  let ledgerWritten = false;
  const roleTokens = {} as Record<UserRole, string>;
  const createdFixtureProductIds: number[] = [];
  const run = Date.now();
  const http = () => request(app.getHttpServer());

  const getRoleToken = (role: UserRole): string => {
    const token = roleTokens[role];
    if (typeof token !== 'string' || token.trim().length === 0) {
      throw new Error(`No access token found for role "${role}"`);
    }
    return token;
  };

  const login = async (username: string) => {
    const response = await http()
      .post('/api/auth/login')
      .send({ usernameOrEmail: username, password: 'Smart@1234' });
    expect(response.status, `login as ${username}`).toBe(200);
    return response.body.accessToken as string;
  };

  const createCategory = async (name: string) => {
    const response = await http()
      .post('/api/categories')
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`)
      .send({ name });
    expect(response.status).toBe(201);
    return response.body.id as number;
  };

  const createProduct = async (
    targetCategoryId: number,
    suffix: string,
    name: string,
    minStock: number,
  ) => {
    const response = await http()
      .post('/api/products')
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`)
      .send({
        sku: `IMS25-${run}-${suffix}`,
        name,
        categoryId: targetCategoryId,
        purchasePrice: 100,
        sellingPrice: 150,
        minStock,
      });
    expect(response.status).toBe(201);
    return response.body.id as number;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    roleTokens[UserRole.Administrator] = await login('sadia');
    roleTokens[UserRole.StoreStaff] = await login('mitu');
    roleTokens[UserRole.SalesStaff] = await login('rafi');
    const admin = await prisma.user.findFirst({ where: { username: 'sadia' } });
    if (!admin) {
      throw new Error('Seeded Administrator user sadia was not found');
    }
    adminUserId = admin.id;

    categoryId = await createCategory(`IMS25 stock ${run}`);
    const fixtures = [
      { suffix: 'at-min', name: `IMS25 ${run} At Min`, stockQty: 5 },
      { suffix: 'below-min', name: `IMS25 ${run} Below Min`, stockQty: 4 },
      { suffix: 'above-min', name: `IMS25 ${run} Above Min`, stockQty: 10 },
    ];
    for (const fixture of fixtures) {
      createdFixtureProductIds.push(
        await createProduct(categoryId, fixture.suffix, fixture.name, 5),
      );
    }

    // Keep the product snapshot and its append-only ledger in sync for reconciliation.
    await prisma.$transaction(async (tx) => {
      for (let index = 0; index < fixtures.length; index += 1) {
        const productId = BigInt(createdFixtureProductIds[index]);
        const stockQty = fixtures[index].stockQty;
        await tx.stockMovement.create({
          data: {
            productId,
            type: 'RECEIPT',
            quantity: stockQty,
            stockBefore: 0,
            stockAfter: stockQty,
            refType: 'PURCHASE_ORDER',
            refId: 1n,
            userId: adminUserId,
          },
        });
        await tx.product.update({ where: { id: productId }, data: { stockQty } });
      }
    });
    fixtureLedgerWritten = true;

    inactiveCategoryId = await createCategory(`IMS25 inactive ${run}`);
    inactiveProductId = await createProduct(
      inactiveCategoryId,
      'inactive',
      `IMS25 ${run} Inactive`,
      5,
    );
    await prisma.product.update({
      where: { id: BigInt(inactiveProductId) },
      data: { isActive: false },
    });
  });

  afterAll(async () => {
    if (app) {
      const cleanableIds = [inactiveProductId].filter(Boolean);
      if (!fixtureLedgerWritten) {
        cleanableIds.push(...createdFixtureProductIds);
      }
      if (ledgerProductId && !ledgerWritten) {
        cleanableIds.push(ledgerProductId);
      }
      if (cleanableIds.length > 0) {
        await prisma.product.deleteMany({
          where: { id: { in: cleanableIds.map((id) => BigInt(id)) } },
        });
      }
      if (inactiveCategoryId) {
        await prisma.category.delete({ where: { id: inactiveCategoryId } });
      }
      if (categoryId && !fixtureLedgerWritten) {
        await prisma.category.delete({ where: { id: categoryId } });
      }
      if (ledgerCategoryId && !ledgerWritten) {
        await prisma.category.delete({ where: { id: ledgerCategoryId } });
      }
      // Movements can never be deleted, so the kept fixtures are made inactive; this keeps repeated runs from adding active low-stock products to the Inventory screen and dashboards.
      if (fixtureLedgerWritten) {
        await prisma.product.updateMany({
          where: { id: { in: createdFixtureProductIds.map((id) => BigInt(id)) } },
          data: { isActive: false },
        });
        await prisma.category.updateMany({
          where: { id: categoryId },
          data: { isActive: false },
        });
      }
      if (ledgerWritten && ledgerProductId && ledgerCategoryId) {
        await prisma.product.updateMany({
          where: { id: BigInt(ledgerProductId) },
          data: { isActive: false },
        });
        await prisma.category.updateMany({
          where: { id: ledgerCategoryId },
          data: { isActive: false },
        });
      }
      await app.close();
    }
  });

  it('requires authentication and allows all signed-in roles to list stock', async () => {
    const unauthenticated = await http().get(`/api/inventory/stock?categoryId=${categoryId}`);
    expect(unauthenticated.status).toBe(401);

    for (const role of [UserRole.Administrator, UserRole.StoreStaff, UserRole.SalesStaff]) {
      const response = await http()
        .get(`/api/inventory/stock?categoryId=${categoryId}`)
        .set('Authorization', `Bearer ${getRoleToken(role)}`);
      expect(response.status, role).toBe(200);
      expect(response.body).toMatchObject({ page: 1, pageSize: 20, total: 3 });
    }
  });

  it('returns only stock fields and hides inactive products and isActive from Sales Staff', async () => {
    const response = await http()
      .get(`/api/inventory/stock?categoryId=${categoryId}&status=all`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.SalesStaff)}`);

    expect(response.status).toBe(200);
    expect(response.body.total).toBe(3);
    for (const item of response.body.items) {
      expect(item).not.toHaveProperty('isActive');
      expect(item).not.toHaveProperty('stockValue');
      expect(item).not.toHaveProperty('purchasePrice');
      expect(item).not.toHaveProperty('sellingPrice');
      expect(item).not.toHaveProperty('warnings');
      expect(typeof item.lastMovementAt === 'string' || item.lastMovementAt === null).toBe(true);
    }
  });

  it('shows isActive to managing roles and hides inactive products from Sales Staff by id', async () => {
    const adminResponse = await http()
      .get(`/api/inventory/stock/${inactiveProductId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(adminResponse.status).toBe(200);
    expect(adminResponse.body.isActive).toBe(false);

    const salesResponse = await http()
      .get(`/api/inventory/stock/${inactiveProductId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.SalesStaff)}`);
    expect(salesResponse.status).toBe(404);

    const inactiveList = await http()
      .get(`/api/inventory/stock?categoryId=${inactiveCategoryId}&status=inactive`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(inactiveList.status).toBe(200);
    expect(inactiveList.body.total).toBe(1);

    const salesList = await http()
      .get(`/api/inventory/stock?categoryId=${inactiveCategoryId}&status=all`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.SalesStaff)}`);
    expect(salesList.status).toBe(200);
    expect(salesList.body.total).toBe(0);
  });

  it('filters low stock strictly below the threshold and filters by category', async () => {
    const list = (query: string) =>
      http()
        .get(`/api/inventory/stock?categoryId=${categoryId}&${query}`)
        .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);

    const low = await list('lowStock=true');
    expect(low.status).toBe(200);
    expect(low.body.items.map((item: { stockQty: number }) => item.stockQty)).toEqual([4]);
    expect(low.body.total).toBe(1);

    const notLow = await list('lowStock=false');
    expect(notLow.status).toBe(200);
    expect(notLow.body.items.map((item: { stockQty: number }) => item.stockQty)).toEqual([10, 5]);
    expect(notLow.body.total).toBe(2);

    const category = await http()
      .get(`/api/inventory/stock?categoryId=${categoryId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(category.status).toBe(200);
    expect(category.body.total).toBe(3);
    expect(
      category.body.items.every((item: { categoryId: number }) => item.categoryId === categoryId),
    ).toBe(true);

    const absentCategory = await prisma.category.create({
      data: { name: `IMS25 absent ${run}`, createdBy: adminUserId },
    });
    await prisma.category.delete({ where: { id: absentCategory.id } });
    const missingCategory = await http()
      .get(`/api/inventory/stock?categoryId=${absentCategory.id}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(missingCategory.status).toBe(200);
    expect(missingCategory.body).toMatchObject({ items: [], total: 0 });
  });

  it('returns 400 for invalid query values and invalid ids, and 404 for an unknown id', async () => {
    for (const [field, value] of [
      ['page', '1e20'],
      ['page', String(MAX_PAGE + 1)],
      ['pageSize', '101'],
      ['categoryId', '2147483648'],
      ['categoryId', 'abc'],
      ['lowStock', 'maybe'],
    ]) {
      const response = await http()
        .get(`/api/inventory/stock?${field}=${encodeURIComponent(value)}`)
        .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
      expect(response.status, `${field}=${value}`).toBe(400);
    }

    for (const id of ['0', '-1', 'abc', '9223372036854775807']) {
      const response = await http()
        .get(`/api/inventory/stock/${id}`)
        .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
      expect(response.status, `id=${id}`).toBe(400);
    }

    const missing = await http()
      .get('/api/inventory/stock/99999999')
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(missing.status).toBe(404);
  });

  it.each([
    ['page', '1.0'],
    ['page', '1e1'],
    ['page', '1.5'],
    ['page', 'abc'],
    ['page', ''],
    ['pageSize', '1.0'],
    ['pageSize', '1e1'],
    ['pageSize', '1.5'],
    ['pageSize', 'abc'],
    ['pageSize', ''],
    ['categoryId', '1.0'],
    ['categoryId', '1e1'],
    ['categoryId', '1.5'],
    ['categoryId', 'abc'],
    ['categoryId', ''],
  ])('rejects non-digit %s query value "%s"', async (field, value) => {
    const response = await http()
      .get(`/api/inventory/stock?${field}=${encodeURIComponent(value)}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);

    expect(response.status).toBe(400);
    const message = [response.body.message].flat().join(' ');
    expect(message).toContain(field);
    expect(message).toMatch(/integer|whole number/i);
  });

  it('accepts digit-only stock query values and keeps an out-of-range page empty', async () => {
    const valid = await http()
      .get(`/api/inventory/stock?page=1&pageSize=1&categoryId=${categoryId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(valid.status).toBe(200);
    expect(valid.body).toMatchObject({ page: 1, pageSize: 1, total: 3 });

    const beyond = await http()
      .get(`/api/inventory/stock?page=${MAX_PAGE}&pageSize=1&categoryId=${categoryId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(beyond.status).toBe(200);
    expect(beyond.body).toMatchObject({ items: [], page: MAX_PAGE, pageSize: 1, total: 3 });
  });

  it.each(['1.0', '1e0', '1e1', '1.5', '+1', '0', 'abc'])(
    'rejects non-whole stock id "%s"',
    async (id) => {
      const response = await http()
        .get(`/api/inventory/stock/${id}`)
        .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(/id.*whole number/i);
    },
  );

  it('accepts a digit-only existing stock id', async () => {
    const response = await http()
      .get(`/api/inventory/stock/${createdFixtureProductIds[0]}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);

    expect(response.status).toBe(200);
  });

  it('keeps current stock equal to the append-only ledger and passes reconciliation', async () => {
    ledgerCategoryId = await createCategory(`IMS25 ledger ${run}`);
    ledgerProductId = await createProduct(ledgerCategoryId, 'ledger', `IMS25 ${run} Ledger`, 5);
    const productId = BigInt(ledgerProductId);

    await prisma.$transaction(async (tx) => {
      await tx.stockMovement.create({
        data: {
          productId,
          type: 'RECEIPT',
          quantity: 10,
          stockBefore: 0,
          stockAfter: 10,
          refType: 'PURCHASE_ORDER',
          refId: 1n,
          userId: adminUserId,
        },
      });
      await tx.product.update({ where: { id: productId }, data: { stockQty: 10 } });
      await tx.stockMovement.create({
        data: {
          productId,
          type: 'SALE',
          quantity: -3,
          stockBefore: 10,
          stockAfter: 7,
          refType: 'SALES_INVOICE',
          refId: 1n,
          userId: adminUserId,
        },
      });
      await tx.product.update({ where: { id: productId }, data: { stockQty: 7 } });
    });
    ledgerWritten = true;

    const detail = await http()
      .get(`/api/inventory/stock/${ledgerProductId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(detail.status).toBe(200);
    expect(detail.body.stockQty).toBe(7);

    const list = await http()
      .get(`/api/inventory/stock?categoryId=${ledgerCategoryId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(list.status).toBe(200);
    expect(list.body.items[0].stockQty).toBe(7);

    const ledgerRows = await prisma.$queryRaw<Array<{ ledger_qty: bigint }>>`
      SELECT COALESCE(SUM(quantity), 0)::bigint AS ledger_qty
      FROM stock_movements
      WHERE product_id = ${productId}
    `;
    expect(detail.body.stockQty).toBe(Number(ledgerRows[0].ledger_qty));
    expect(list.body.items[0].stockQty).toBe(Number(ledgerRows[0].ledger_qty));

    const createdIds = [...createdFixtureProductIds, inactiveProductId, ledgerProductId].map((id) =>
      BigInt(id),
    );
    const reconciliation = await prisma.$queryRaw<Array<{ id: bigint }>>`
      SELECT p.id
      FROM products p
      LEFT JOIN stock_movements m ON m.product_id = p.id
      WHERE p.id IN (${Prisma.join(createdIds)})
      GROUP BY p.id
      HAVING p.stock_qty <> COALESCE(SUM(m.quantity), 0)
    `;
    expect(reconciliation).toEqual([]);
  });

  it('rejects null byte search text q=%00 with 400 (IMS-26)', async () => {
    const response = await http()
      .get('/api/inventory/stock?q=%00')
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);

    expect(response.status).toBe(400);
    const message = [response.body.message].flat().join(' ');
    expect(message).toContain('Search text contains an invalid character');
  });

  it('searches by name and SKU case-insensitively and treats LIKE wildcards literally (IMS-26)', async () => {
    const byName = await http()
      .get(`/api/inventory/stock?categoryId=${categoryId}&q=below%20min`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(byName.status).toBe(200);
    expect(byName.body.total).toBe(1);
    expect(byName.body.items[0].name).toBe(`IMS25 ${run} Below Min`);

    const bySku = await http()
      .get(`/api/inventory/stock?categoryId=${categoryId}&q=ims25-${run}-at-min`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(bySku.status).toBe(200);
    expect(bySku.body.total).toBe(1);
    expect(bySku.body.items[0].sku).toBe(`IMS25-${run}-at-min`);

    const wildcardPercent = await http()
      .get(`/api/inventory/stock?categoryId=${categoryId}&q=${encodeURIComponent('%')}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(wildcardPercent.status).toBe(200);
    expect(wildcardPercent.body.total).toBe(0);

    const wildcardUnderscore = await http()
      .get(`/api/inventory/stock?categoryId=${categoryId}&q=${encodeURIComponent('_')}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(wildcardUnderscore.status).toBe(200);
    expect(wildcardUnderscore.body.total).toBe(0);
  });

  it('returns stockValue for Administrator and Store Staff and hides it from Sales Staff (IMS-26)', async () => {
    // Fixture products have purchasePrice = 100 and stockQty values 10, 5 and 4.
    for (const role of [UserRole.Administrator, UserRole.StoreStaff]) {
      const list = await http()
        .get(`/api/inventory/stock?categoryId=${categoryId}`)
        .set('Authorization', `Bearer ${getRoleToken(role)}`);
      expect(list.status, role).toBe(200);
      expect(list.body.items.map((item: { stockValue: string }) => item.stockValue)).toEqual([
        '1000.00',
        '500.00',
        '400.00',
      ]);

      const detail = await http()
        .get(`/api/inventory/stock/${createdFixtureProductIds[0]}`)
        .set('Authorization', `Bearer ${getRoleToken(role)}`);
      expect(detail.status, role).toBe(200);
      expect(detail.body.stockValue).toBe('500.00');
    }

    const salesList = await http()
      .get(`/api/inventory/stock?categoryId=${categoryId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.SalesStaff)}`);
    expect(salesList.status).toBe(200);
    for (const item of salesList.body.items) {
      expect(item).not.toHaveProperty('stockValue');
    }

    const salesDetail = await http()
      .get(`/api/inventory/stock/${createdFixtureProductIds[0]}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.SalesStaff)}`);
    expect(salesDetail.status).toBe(200);
    expect(salesDetail.body).not.toHaveProperty('stockValue');
  });

  it('returns latest movement timestamp as lastMovementAt and null when none exist (IMS-26)', async () => {
    const productWithMovementId = createdFixtureProductIds[0];
    const latestMovement = await prisma.stockMovement.findFirst({
      where: { productId: BigInt(productWithMovementId) },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    expect(latestMovement).not.toBeNull();
    const expectedIso = latestMovement!.createdAt.toISOString();

    const listWithMovement = await http()
      .get(`/api/inventory/stock?categoryId=${categoryId}&q=at-min`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(listWithMovement.status).toBe(200);
    expect(listWithMovement.body.items[0].lastMovementAt).toBe(expectedIso);

    const detailWithMovement = await http()
      .get(`/api/inventory/stock/${productWithMovementId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(detailWithMovement.status).toBe(200);
    expect(detailWithMovement.body.lastMovementAt).toBe(expectedIso);

    const detailNoMovement = await http()
      .get(`/api/inventory/stock/${inactiveProductId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(detailNoMovement.status).toBe(200);
    expect(detailNoMovement.body.lastMovementAt).toBeNull();

    const listNoMovement = await http()
      .get(`/api/inventory/stock?categoryId=${inactiveCategoryId}&status=inactive`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(listNoMovement.status).toBe(200);
    expect(listNoMovement.body.items[0].lastMovementAt).toBeNull();
  });
});
