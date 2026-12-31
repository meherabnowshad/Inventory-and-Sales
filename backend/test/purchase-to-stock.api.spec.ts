import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Purchase to stock flow (IMS-24)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let categoryId: number;
  let supplierId: number;
  let adminUserId: number;
  const tokens: Record<string, string> = {};
  const runId = randomBytes(3).readUIntBE(0, 3).toString(36).toUpperCase().padStart(5, '0');
  const PREFIX = `QA-INT${runId}`;
  const phoneSuffix = String(randomBytes(4).readUInt32BE(0) % 100000000).padStart(8, '0');
  const createdIds: number[] = [];
  const failureName = `ims24_fail_${runId.toLowerCase()}`;
  const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
  let productNumber = 0;
  let categoryNumber = 0;
  let supplierNumber = 0;
  const http = () => request(app!.getHttpServer());

  const as = (user: string) => ({
    get: (url: string) =>
      request(app!.getHttpServer()).get(url).set('Authorization', `Bearer ${tokens[user]}`),
    post: (url: string) =>
      request(app!.getHttpServer()).post(url).set('Authorization', `Bearer ${tokens[user]}`),
    patch: (url: string) =>
      request(app!.getHttpServer()).patch(url).set('Authorization', `Bearer ${tokens[user]}`),
  });

  const makeCategory = async () => {
    categoryNumber += 1;
    const response = await as('sadia')
      .post('/api/categories')
      .send({ name: `${PREFIX} category ${categoryNumber}` })
      .expect(201);
    return Number(response.body.id);
  };

  const makeSupplier = async () => {
    const prefixes = ['018', '017', '016', '015', '014', '013', '012', '011'];
    const prefix = prefixes[supplierNumber];
    if (!prefix) throw new Error('IMS-24 supplier fixture capacity exceeded');
    supplierNumber += 1;
    const response = await as('sadia')
      .post('/api/suppliers')
      .send({
        name: `${PREFIX} supplier ${supplierNumber}`,
        phone: `${prefix}${phoneSuffix}`,
      })
      .expect(201);
    return Number(response.body.id);
  };

  const makeProduct = async (
    minStock = 0,
    purchasePrice = 700,
    sellingPrice = 950,
    targetCategoryId = categoryId,
  ) => {
    productNumber += 1;
    const response = await as('sadia')
      .post('/api/products')
      .send({
        sku: `${PREFIX}-${productNumber}`,
        name: `${PREFIX} product ${productNumber}`,
        categoryId: targetCategoryId,
        purchasePrice,
        sellingPrice,
        minStock,
      })
      .expect(201);
    return {
      id: Number(response.body.id),
      purchasePrice: response.body.purchasePrice as string,
      sellingPrice: response.body.sellingPrice as string,
    };
  };

  const createPo = async (
    lines: { productId: number; quantity: number; unitCost?: number }[],
    targetSupplierId = supplierId,
  ) => {
    const response = await as('sadia')
      .post('/api/purchase-orders')
      .send({
        supplierId: targetSupplierId,
        orderDate: '2026-12-29',
        expectedDate: '2027-01-05',
        lines: lines.map((line) => ({
          productId: line.productId,
          quantity: line.quantity,
          unitCost: line.unitCost ?? 10,
        })),
      })
      .expect(201);
    createdIds.push(Number(response.body.id));
    return response.body;
  };

  const orderedPo = async (
    lines: { productId: number; quantity: number; unitCost?: number }[],
    targetSupplierId = supplierId,
  ) => {
    const po = await createPo(lines, targetSupplierId);
    await as('sadia').post(`/api/purchase-orders/${po.id}/order`).expect(200);
    return po;
  };

  const stockOf = (id: number) =>
    prisma.product.findUniqueOrThrow({
      where: { id: BigInt(id) },
      select: { stockQty: true },
    });

  const movementsOf = (poId: number) =>
    prisma.stockMovement.findMany({
      where: { refType: 'PURCHASE_ORDER', refId: BigInt(poId) },
      orderBy: [{ productId: 'asc' }, { id: 'asc' }],
    });

  const dropFailureTrigger = async () => {
    try {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${failureName}" ON stock_movements`);
    } finally {
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${failureName}"()`);
    }
  };

  const reconciliationMismatches = () =>
    prisma.$queryRaw<{ id: bigint }[]>`
      SELECT p.id
      FROM products p
      LEFT JOIN stock_movements m ON m.product_id = p.id
      WHERE p.name LIKE ${`${PREFIX}%`}
      GROUP BY p.id
      HAVING p.stock_qty <> COALESCE(SUM(m.quantity), 0)
    `;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    for (const user of ['sadia', 'mitu', 'rafi']) {
      const response = await http()
        .post('/api/auth/login')
        .send({ usernameOrEmail: user, password: 'Smart@1234' });
      expect(response.status, `login as ${user}`).toBe(200);
      tokens[user] = response.body.accessToken;
      expect(tokens[user]).toBeTruthy();
      if (user === 'sadia') adminUserId = response.body.user.id;
    }

    categoryId = await makeCategory();
    supplierId = await makeSupplier();
  });

  afterAll(async () => {
    if (!app || !prisma) {
      await app?.close();
      return;
    }

    const cleanupFailures: string[] = [];
    try {
      try {
        await prisma.purchaseOrder.deleteMany({
          where: { id: { in: createdIds.map(BigInt) } },
        });
      } catch (error) {
        cleanupFailures.push(`purchase orders: ${errorMessage(error)}`);
        console.error(`Could not delete ${PREFIX} purchase orders`, error);
      }

      const cleanupMasterData = async (
        label: string,
        remove: () => Promise<unknown>,
        deactivate: () => Promise<unknown>,
      ) => {
        try {
          await remove();
        } catch (error) {
          console.warn(`Could not delete ${PREFIX} ${label}; deactivating those fixtures`, error);
          try {
            await deactivate();
          } catch (deactivationError) {
            cleanupFailures.push(`${label}: ${errorMessage(deactivationError)}`);
            console.error(`Could not deactivate ${PREFIX} ${label}`, deactivationError);
          }
        }
      };

      await cleanupMasterData(
        'products',
        () => prisma.product.deleteMany({ where: { sku: { startsWith: PREFIX } } }),
        () =>
          prisma.product.updateMany({
            where: { sku: { startsWith: PREFIX } },
            data: { isActive: false },
          }),
      );
      await cleanupMasterData(
        'suppliers',
        () => prisma.supplier.deleteMany({ where: { name: { startsWith: PREFIX } } }),
        () =>
          prisma.supplier.updateMany({
            where: { name: { startsWith: PREFIX } },
            data: { isActive: false },
          }),
      );
      await cleanupMasterData(
        'categories',
        () => prisma.category.deleteMany({ where: { name: { startsWith: PREFIX } } }),
        () =>
          prisma.category.updateMany({
            where: { name: { startsWith: PREFIX } },
            data: { isActive: false },
          }),
      );
      try {
        await dropFailureTrigger();
      } catch (error) {
        cleanupFailures.push(`temporary trigger: ${errorMessage(error)}`);
        console.error(`Could not drop ${failureName} trigger and function`, error);
      }
      expect(cleanupFailures).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('TC-INT-01 happy path', async () => {
    const targetCategoryId = await makeCategory();
    const targetSupplierId = await makeSupplier();
    const product = await makeProduct(0, 700, 950, targetCategoryId);
    const po = await orderedPo(
      [{ productId: product.id, quantity: 50, unitCost: 760 }],
      targetSupplierId,
    );
    expect(po).toMatchObject({
      total: '38000.00',
      lines: [
        expect.objectContaining({
          quantity: 50,
          unitCost: '760.00',
          lineTotal: '38000.00',
        }),
      ],
    });
    const before = await as('sadia').get(`/api/products/${product.id}`).expect(200);
    expect(before.body.stockQty).toBe(0);
    expect(before.body.purchasePrice).toBe('700.00');

    const received = await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(200);
    expect(received.body.status).toBe('RECEIVED');
    expect(typeof received.body.receivedBy).toBe('number');
    expect(received.body.receivedBy).toBeTruthy();
    expect(typeof received.body.receivedAt).toBe('string');
    expect(Number.isNaN(Date.parse(received.body.receivedAt))).toBe(false);

    const productResponse = await as('sadia').get(`/api/products/${product.id}`).expect(200);
    expect(productResponse.body.stockQty).toBe(50);
    expect(productResponse.body.purchasePrice).toBe('700.00');
    expect(productResponse.body.purchasePrice).toBe(before.body.purchasePrice);
    expect(productResponse.body.sellingPrice).toBe(before.body.sellingPrice);

    expect(await movementsOf(po.id)).toMatchObject([
      {
        productId: BigInt(product.id),
        type: 'RECEIPT',
        quantity: 50,
        stockBefore: 0,
        stockAfter: 50,
        refType: 'PURCHASE_ORDER',
        refId: BigInt(po.id),
        userId: BigInt(adminUserId),
      },
    ]);
  });

  it('TC-INT-02 receipts add up', async () => {
    const products = [
      { product: await makeProduct(), quantity: 10 },
      { product: await makeProduct(), quantity: 20 },
      { product: await makeProduct(), quantity: 5 },
    ];
    const po = await orderedPo(
      products.map(({ product, quantity }) => ({ productId: product.id, quantity })),
    );

    await as('mitu').post(`/api/purchase-orders/${po.id}/receive`).expect(200);

    const movements = await movementsOf(po.id);
    expect(movements).toHaveLength(3);
    expect(movements.every((movement) => movement.type === 'RECEIPT')).toBe(true);
    for (const { product, quantity } of products) {
      expect((await stockOf(product.id)).stockQty).toBe(quantity);
      const productMovements = await prisma.stockMovement.findMany({
        where: { productId: BigInt(product.id) },
        select: { quantity: true },
      });
      expect(productMovements.reduce((total, movement) => total + movement.quantity, 0)).toBe(
        quantity,
      );
    }
  });

  it('TC-INT-03 low stock', async () => {
    const product = await makeProduct(10);
    const seedPo = await orderedPo([{ productId: product.id, quantity: 2 }]);
    await as('sadia').post(`/api/purchase-orders/${seedPo.id}/receive`).expect(200);

    const lowStock = () =>
      as('sadia')
        .get(`/api/products?q=${encodeURIComponent(PREFIX)}&lowStock=true`)
        .expect(200);
    expect(
      (await lowStock()).body.items.some((item: { id: number }) => item.id === product.id),
    ).toBe(true);

    const po = await orderedPo([{ productId: product.id, quantity: 20 }]);
    await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(200);
    expect(
      (await lowStock()).body.items.some((item: { id: number }) => item.id === product.id),
    ).toBe(false);
    expect((await stockOf(product.id)).stockQty).toBe(22);
  });

  it('TC-INT-04 status does not change stock', async () => {
    const draftProduct = await makeProduct();
    const orderedProduct = await makeProduct();
    const cancelledProduct = await makeProduct();
    const draft = await createPo([{ productId: draftProduct.id, quantity: 4 }]);
    const ordered = await orderedPo([{ productId: orderedProduct.id, quantity: 5 }]);
    const cancelled = await createPo([{ productId: cancelledProduct.id, quantity: 6 }]);
    await as('sadia').post(`/api/purchase-orders/${cancelled.id}/cancel`).expect(200);

    expect(
      (await as('sadia').get(`/api/purchase-orders/${draft.id}`).expect(200)).body.status,
    ).toBe('DRAFT');
    expect(
      (await as('sadia').get(`/api/purchase-orders/${ordered.id}`).expect(200)).body.status,
    ).toBe('ORDERED');
    expect(
      (await as('sadia').get(`/api/purchase-orders/${cancelled.id}`).expect(200)).body.status,
    ).toBe('CANCELLED');

    for (const { product, po } of [
      { product: draftProduct, po: draft },
      { product: orderedProduct, po: ordered },
      { product: cancelledProduct, po: cancelled },
    ]) {
      expect((await stockOf(product.id)).stockQty).toBe(0);
      expect(await movementsOf(po.id)).toEqual([]);
    }
  });

  it('TC-INT-05 failed receive changes nothing', async () => {
    const productA = await makeProduct();
    const productB = await makeProduct();
    expect(productA.id).toBeLessThan(productB.id);
    const seedPo = await orderedPo([{ productId: productB.id, quantity: 1 }]);
    await as('sadia').post(`/api/purchase-orders/${seedPo.id}/receive`).expect(200);
    const po = await orderedPo([
      { productId: productA.id, quantity: 5, unitCost: 100 },
      { productId: productB.id, quantity: 2147483647, unitCost: 0.01 },
    ]);

    const response = await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(422);
    expect(response.body.code).toBe('STOCK_QUANTITY_TOO_LARGE');
    expect((await stockOf(productA.id)).stockQty).toBe(0);
    expect((await stockOf(productB.id)).stockQty).toBe(1);
    expect(await movementsOf(po.id)).toEqual([]);
    expect((await as('sadia').get(`/api/purchase-orders/${po.id}`).expect(200)).body.status).toBe(
      'ORDERED',
    );
  });

  it('TC-INT-06 forced failure', async () => {
    const first = await makeProduct();
    const second = await makeProduct();
    expect(first.id).toBeLessThan(second.id);
    const po = await orderedPo([
      { productId: first.id, quantity: 2 },
      { productId: second.id, quantity: 3 },
    ]);
    const secondId = Number(second.id);
    expect(Number.isSafeInteger(secondId)).toBe(true);

    try {
      await prisma.$executeRawUnsafe(`
          CREATE FUNCTION "${failureName}"() RETURNS trigger
          LANGUAGE plpgsql
          AS $function$
          BEGIN
            RAISE EXCEPTION 'IMS-24 receive rollback test failure';
          END;
          $function$
        `);
      await prisma.$executeRawUnsafe(`
          CREATE TRIGGER "${failureName}"
          BEFORE INSERT ON stock_movements
          FOR EACH ROW
          WHEN (NEW.product_id = ${secondId})
          EXECUTE FUNCTION "${failureName}"()
        `);
      await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(500);
    } finally {
      await dropFailureTrigger();
    }

    expect((await stockOf(first.id)).stockQty).toBe(0);
    expect((await stockOf(second.id)).stockQty).toBe(0);
    expect(await movementsOf(po.id)).toEqual([]);
    expect((await as('sadia').get(`/api/purchase-orders/${po.id}`).expect(200)).body.status).toBe(
      'ORDERED',
    );

    await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(200);
    expect((await stockOf(first.id)).stockQty).toBe(2);
    expect((await stockOf(second.id)).stockQty).toBe(3);
    expect(await movementsOf(po.id)).toHaveLength(2);
  }, 30_000);

  it('TC-INT-07 double receive', async () => {
    const product = await makeProduct();
    const po = await orderedPo([{ productId: product.id, quantity: 7 }]);
    await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(200);
    const movementCount = (await movementsOf(po.id)).length;
    const second = await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(409);

    expect(second.body.code).toBe('ALREADY_RECEIVED');
    expect((await stockOf(product.id)).stockQty).toBe(7);
    expect(await movementsOf(po.id)).toHaveLength(movementCount);
  });

  it('TC-INT-08 cancel/order/edit after receive each return 409 and change nothing', async () => {
    const product = await makeProduct();
    const po = await orderedPo([{ productId: product.id, quantity: 9 }]);
    await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(200);
    const before = (await as('sadia').get(`/api/purchase-orders/${po.id}`).expect(200)).body;
    const movementCount = (await movementsOf(po.id)).length;

    const cancel = await as('sadia').post(`/api/purchase-orders/${po.id}/cancel`).expect(409);
    expect(cancel.body.code).toBe('INVALID_TRANSITION');
    const order = await as('sadia').post(`/api/purchase-orders/${po.id}/order`).expect(409);
    expect(order.body.code).toBe('INVALID_TRANSITION');
    const edit = await as('sadia')
      .patch(`/api/purchase-orders/${po.id}`)
      .send({ expectedDate: '2027-02-01' })
      .expect(409);
    expect(edit.body.code).toBe('PURCHASE_ORDER_NOT_EDITABLE');

    expect((await as('sadia').get(`/api/purchase-orders/${po.id}`).expect(200)).body).toEqual(
      before,
    );
    expect((await stockOf(product.id)).stockQty).toBe(9);
    expect(await movementsOf(po.id)).toHaveLength(movementCount);
  });

  it('TC-INT-09 roles', async () => {
    const salesProduct = await makeProduct();
    const salesPo = await orderedPo([{ productId: salesProduct.id, quantity: 4 }]);
    await as('rafi').post(`/api/purchase-orders/${salesPo.id}/receive`).expect(403);
    expect((await stockOf(salesProduct.id)).stockQty).toBe(0);
    expect((await movementsOf(salesPo.id)).length).toBe(0);
    expect(
      (await as('rafi').get(`/api/products/${salesProduct.id}`).expect(200)).body.stockQty,
    ).toBe(0);

    const storeProduct = await makeProduct();
    const storePo = await orderedPo([{ productId: storeProduct.id, quantity: 6 }]);
    await as('mitu').post(`/api/purchase-orders/${storePo.id}/receive`).expect(200);
    expect((await stockOf(storeProduct.id)).stockQty).toBe(6);
  });

  it('TC-INT-10 reconciliation', async () => {
    const productCount = await prisma.product.count({ where: { name: { startsWith: PREFIX } } });
    expect(productCount).toBeGreaterThan(0);
    expect(await reconciliationMismatches()).toEqual([]);
  });
});
