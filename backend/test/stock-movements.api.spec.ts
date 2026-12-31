import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { UserRole } from '../src/auth/constants/roles';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Stock movement ledger API (IMS-27)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminUserId: bigint;
  let storeUserId: bigint;
  let categoryId: number;
  let productAId: number;
  let productBId: number;
  const roleTokens = {} as Record<UserRole, string>;
  const run = Date.now();
  const http = () => request(app.getHttpServer());

  const getRoleToken = (role: UserRole): string => roleTokens[role];

  const login = async (username: string) => {
    const response = await http()
      .post('/api/auth/login')
      .send({ usernameOrEmail: username, password: 'Smart@1234' });
    expect(response.status, `login as ${username}`).toBe(200);
    return response.body.accessToken as string;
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

    const admin = await prisma.user.findFirstOrThrow({ where: { username: 'sadia' } });
    const store = await prisma.user.findFirstOrThrow({ where: { username: 'mitu' } });
    adminUserId = admin.id;
    storeUserId = store.id;

    const category = await prisma.category.create({
      data: { name: `IMS27 ledger ${run}`, createdBy: adminUserId },
    });
    categoryId = category.id;

    const productA = await prisma.product.create({
      data: {
        sku: `IMS27-${run}-A`,
        name: `IMS27 ${run} Alpha`,
        categoryId,
        purchasePrice: 100,
        sellingPrice: 150,
        minStock: 5,
        stockQty: 0,
        createdBy: adminUserId,
      },
    });
    const productB = await prisma.product.create({
      data: {
        sku: `IMS27-${run}-B`,
        name: `IMS27 ${run} Beta`,
        categoryId,
        purchasePrice: 50,
        sellingPrice: 80,
        minStock: 5,
        stockQty: 0,
        createdBy: adminUserId,
      },
    });
    productAId = Number(productA.id);
    productBId = Number(productB.id);

    // Seed movements across Asia/Dhaka day boundary:
    // 2026-12-10 00:00:00+06:00 === 2026-12-09T18:00:00.000Z (included in 2026-12-10)
    // 2026-12-10 23:59:59+06:00 === 2026-12-10T17:59:59.000Z (included in 2026-12-10)
    // 2026-12-11 00:00:00+06:00 === 2026-12-10T18:00:00.000Z (excluded from 2026-12-10)
    await prisma.$transaction(async (tx) => {
      await tx.stockMovement.create({
        data: {
          productId: productA.id,
          type: 'RECEIPT',
          quantity: 10,
          stockBefore: 0,
          stockAfter: 10,
          refType: 'PURCHASE_ORDER',
          refId: 0n,
          userId: storeUserId,
          createdAt: new Date('2026-12-09T18:00:00.000Z'),
        },
      });
      await tx.stockMovement.create({
        data: {
          productId: productA.id,
          type: 'SALE',
          quantity: -3,
          stockBefore: 10,
          stockAfter: 7,
          refType: 'SALES_INVOICE',
          refId: 0n,
          userId: adminUserId,
          createdAt: new Date('2026-12-10T17:59:59.000Z'),
        },
      });
      await tx.stockMovement.create({
        data: {
          productId: productA.id,
          type: 'ADJUSTMENT',
          quantity: -2,
          stockBefore: 7,
          stockAfter: 5,
          refType: 'ADJUSTMENT',
          refId: 0n,
          reason: 'DAMAGED',
          note: 'Box crushed during unloading',
          userId: adminUserId,
          createdAt: new Date('2026-12-10T18:00:00.000Z'),
        },
      });
      await tx.product.update({ where: { id: productA.id }, data: { stockQty: 5 } });

      await tx.stockMovement.create({
        data: {
          productId: productB.id,
          type: 'RECEIPT',
          quantity: 4,
          stockBefore: 0,
          stockAfter: 4,
          refType: 'PURCHASE_ORDER',
          refId: 0n,
          userId: storeUserId,
          createdAt: new Date('2026-12-10T12:00:00.000Z'),
        },
      });
      await tx.product.update({ where: { id: productB.id }, data: { stockQty: 4 } });
    });
  });

  afterAll(async () => {
    if (app) {
      // Movements are append-only, so deactivate fixture products and category.
      const productIds = [productAId, productBId].filter(Boolean).map((id) => BigInt(id));
      if (productIds.length > 0) {
        await prisma.product.updateMany({
          where: { id: { in: productIds } },
          data: { isActive: false },
        });
      }
      if (categoryId) {
        await prisma.category.updateMany({
          where: { id: categoryId },
          data: { isActive: false },
        });
      }
      await app.close();
    }
  });

  it('allows only Administrator (401 unauthenticated, 403 Store Staff and Sales Staff)', async () => {
    const unauth = await http().get('/api/stock-movements');
    expect(unauth.status).toBe(401);

    const storeRes = await http()
      .get('/api/stock-movements')
      .set('Authorization', `Bearer ${getRoleToken(UserRole.StoreStaff)}`);
    expect(storeRes.status).toBe(403);

    const salesRes = await http()
      .get('/api/stock-movements')
      .set('Authorization', `Bearer ${getRoleToken(UserRole.SalesStaff)}`);
    expect(salesRes.status).toBe(403);

    const adminRes = await http()
      .get(`/api/stock-movements?productId=${productAId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(adminRes.status).toBe(200);
  });

  it('returns enriched movements newest first with pagination and reconciliation', async () => {
    const page1 = await http()
      .get(`/api/stock-movements?productId=${productAId}&page=1&pageSize=2`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);

    expect(page1.status).toBe(200);
    expect(page1.body).toMatchObject({
      page: 1,
      pageSize: 2,
      total: 3,
      filteredSum: 5,
      reconciliation: {
        currentStock: 5,
        ledgerSum: 5,
        isReconciled: true,
      },
    });
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.items[0]).toMatchObject({
      productId: productAId,
      productName: `IMS27 ${run} Alpha`,
      productSku: `IMS27-${run}-A`,
      type: 'ADJUSTMENT',
      quantity: -2,
      stockBefore: 7,
      stockAfter: 5,
      refType: 'ADJUSTMENT',
      refId: 0,
      reason: 'DAMAGED',
      note: 'Box crushed during unloading',
      userId: Number(adminUserId),
      createdAt: '2026-12-10T18:00:00.000Z',
    });
    expect(typeof page1.body.items[0].userName).toBe('string');
    expect(page1.body.items[1].type).toBe('SALE');

    const page2 = await http()
      .get(`/api/stock-movements?productId=${productAId}&page=2&pageSize=2`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(page2.status).toBe(200);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.items[0].type).toBe('RECEIPT');
    expect(page2.body.filteredSum).toBe(5);
  });

  it('filters inclusively by Asia/Dhaka calendar dates and keeps reconciliation all-time', async () => {
    const res = await http()
      .get(`/api/stock-movements?productId=${productAId}&from=2026-12-10&to=2026-12-10`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((item: { type: string }) => item.type)).toEqual(['SALE', 'RECEIPT']);
    // Filtered sum on 2026-12-10 (Asia/Dhaka) is +10 + (-3) = +7,
    // while all-time reconciliation stays 5 === 5.
    expect(res.body.filteredSum).toBe(7);
    expect(res.body.reconciliation).toEqual({
      currentStock: 5,
      ledgerSum: 5,
      isReconciled: true,
    });
  });

  it('supports filtering with only from or only to', async () => {
    const fromOnly = await http()
      .get(`/api/stock-movements?productId=${productAId}&from=2026-12-11`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(fromOnly.status).toBe(200);
    expect(fromOnly.body.total).toBe(1);
    expect(fromOnly.body.items[0].type).toBe('ADJUSTMENT');
    expect(fromOnly.body.filteredSum).toBe(-2);

    const toOnly = await http()
      .get(`/api/stock-movements?productId=${productAId}&to=2026-12-10`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(toOnly.status).toBe(200);
    expect(toOnly.body.total).toBe(2);
    expect(toOnly.body.items.map((item: { type: string }) => item.type)).toEqual([
      'SALE',
      'RECEIPT',
    ]);
    expect(toOnly.body.filteredSum).toBe(7);
  });

  it('filters by movement type and userId', async () => {
    const byType = await http()
      .get(`/api/stock-movements?productId=${productAId}&type=ADJUSTMENT`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(byType.status).toBe(200);
    expect(byType.body.total).toBe(1);
    expect(byType.body.filteredSum).toBe(-2);
    expect(byType.body.items[0].reason).toBe('DAMAGED');

    const byUser = await http()
      .get(`/api/stock-movements?productId=${productAId}&userId=${storeUserId}`)
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(byUser.status).toBe(200);
    expect(byUser.body.total).toBe(1);
    expect(byUser.body.items[0].type).toBe('RECEIPT');
  });

  it('returns empty items and null reconciliation for unknown productId', async () => {
    const res = await http()
      .get('/api/stock-movements?productId=999999999')
      .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      items: [],
      total: 0,
      filteredSum: 0,
      reconciliation: null,
    });
  });

  it('rejects invalid query values and reversed date range with 400', async () => {
    const badQueries = [
      'from=2026-12-31&to=2026-12-01',
      'from=2026-02-30',
      'to=2026-13-01',
      'type=TRANSFER',
      'productId=1.0',
      'userId=1e1',
      'page=0',
      'pageSize=101',
    ];
    for (const query of badQueries) {
      const res = await http()
        .get(`/api/stock-movements?${query}`)
        .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);
      expect(res.status, query).toBe(400);
    }
  });
});
