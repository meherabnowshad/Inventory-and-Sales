import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Purchase order receive (IMS-21)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let adminId: bigint;
  let storeStaffId: bigint;
  let supplierId: number;
  let categoryId: number;
  const tokens: Record<string, string> = {};
  const runId = randomBytes(3).readUIntBE(0, 3).toString(36).toUpperCase().padStart(5, '0');
  const PREFIX = `QA-REC${runId}`;
  const phoneSuffix = String(randomBytes(4).readUInt32BE(0) % 100000000).padStart(8, '0');
  const createdIds: number[] = [];
  const productIds: number[] = [];
  const failureName = `ims21_fail_${runId.toLowerCase()}`;
  const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
  let productNumber = 0;
  let supplierNumber = 0;
  const http = () => request(app!.getHttpServer());

  const as = (user: string) => ({
    get: (url: string) =>
      request(app!.getHttpServer()).get(url).set('Authorization', `Bearer ${tokens[user]}`),
    post: (url: string) =>
      request(app!.getHttpServer()).post(url).set('Authorization', `Bearer ${tokens[user]}`),
  });

  const makeSupplier = async () => {
    const prefixes = ['018', '017', '016', '015', '014', '013', '012', '011'];
    const prefix = prefixes[supplierNumber];
    if (!prefix) throw new Error('IMS-21 supplier fixture capacity exceeded');
    supplierNumber += 1;
    return Number(
      (
        await prisma.supplier.create({
          data: {
            name: `${PREFIX} supplier ${supplierNumber}`,
            phone: `${prefix}${phoneSuffix}`,
            isActive: true,
            createdBy: adminId,
          },
        })
      ).id,
    );
  };

  const makeProduct = async (stock: number, purchasePrice = '10.00') => {
    productNumber += 1;
    const product = await prisma.$transaction(async (tx) => {
      const made = await tx.product.create({
        data: {
          sku: `${PREFIX}-${productNumber}`,
          name: `${PREFIX} product ${productNumber}`,
          categoryId,
          purchasePrice,
          sellingPrice: '20.00',
          stockQty: stock,
          createdBy: adminId,
        },
        select: { id: true, purchasePrice: true, sellingPrice: true },
      });
      if (stock > 0) {
        await tx.stockMovement.create({
          data: {
            productId: made.id,
            type: 'RECEIPT',
            quantity: stock,
            stockBefore: 0,
            stockAfter: stock,
            refType: 'PURCHASE_ORDER',
            refId: 0n,
            userId: adminId,
          },
        });
      }
      return made;
    });
    const id = Number(product.id);
    productIds.push(id);
    return {
      id,
      purchasePrice: product.purchasePrice.toFixed(2),
      sellingPrice: product.sellingPrice.toFixed(2),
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

  const rowOf = async (id: number) => {
    const rows = await prisma.$queryRaw<
      { status: string; received_by: bigint | null; received_at: Date | null }[]
    >`
      SELECT status, received_by, received_at
      FROM purchase_orders WHERE id = ${BigInt(id)}`;
    return rows[0];
  };

  const movementsOf = (poId: number) =>
    prisma.stockMovement.findMany({
      where: { refType: 'PURCHASE_ORDER', refId: BigInt(poId) },
      orderBy: [{ productId: 'asc' }, { id: 'asc' }],
    });

  const reconciliationMismatches = (ids: number[]) =>
    prisma.$queryRaw<{ id: bigint }[]>`
      SELECT p.id
      FROM products p
      LEFT JOIN stock_movements m ON m.product_id = p.id
      WHERE p.id IN (${Prisma.join(ids.map((id) => BigInt(id)))})
      GROUP BY p.id
      HAVING p.stock_qty <> COALESCE(SUM(m.quantity), 0)
    `;

  const dropFailureTrigger = async () => {
    try {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${failureName}" ON stock_movements`);
    } finally {
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS "${failureName}"()`);
    }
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

    for (const user of ['sadia', 'mitu', 'rafi']) {
      const response = await http()
        .post('/api/auth/login')
        .send({ usernameOrEmail: user, password: 'Smart@1234' });
      expect(response.status, `login as ${user}`).toBe(200);
      tokens[user] = response.body.accessToken;
      expect(tokens[user]).toBeTruthy();
    }

    const admin = await prisma.user.findFirstOrThrow({
      where: { username: 'sadia' },
      select: { id: true },
    });
    const storeStaff = await prisma.user.findFirstOrThrow({
      where: { username: 'mitu' },
      select: { id: true },
    });
    adminId = admin.id;
    storeStaffId = storeStaff.id;
    categoryId = (
      await prisma.category.create({
        data: { name: `${PREFIX} category`, createdBy: adminId },
      })
    ).id;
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

  describe('access', () => {
    it('requires a token and denies Sales Staff without changing the Ordered PO', async () => {
      const product = await makeProduct(10);
      const po = await orderedPo([{ productId: product.id, quantity: 5 }]);
      await http().post(`/api/purchase-orders/${po.id}/receive`).expect(401);
      const forbidden = await as('rafi').post(`/api/purchase-orders/${po.id}/receive`).expect(403);

      expect(forbidden.body.statusCode).toBe(403);
      expect((await rowOf(po.id)).status).toBe('ORDERED');
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(product.id) } })).stockQty,
      ).toBe(10);
      expect(await movementsOf(po.id)).toEqual([]);
    });
  });

  describe('happy paths', () => {
    it('TC-REC-01 receives one line and records the receiver and movement', async () => {
      const product = await makeProduct(10);
      const po = await orderedPo([{ productId: product.id, quantity: 5 }]);
      const response = await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(200);

      expect(response.body.status).toBe('RECEIVED');
      expect(response.body.receivedBy).toBe(Number(adminId));
      expect(typeof response.body.receivedBy).toBe('number');
      expect(typeof response.body.receivedAt).toBe('string');
      expect(Number.isNaN(Date.parse(response.body.receivedAt))).toBe(false);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(product.id) } })).stockQty,
      ).toBe(15);

      const movements = await movementsOf(po.id);
      expect(movements).toHaveLength(1);
      expect(movements[0]).toMatchObject({
        productId: BigInt(product.id),
        type: 'RECEIPT',
        quantity: 5,
        stockBefore: 10,
        stockAfter: 15,
        refType: 'PURCHASE_ORDER',
        refId: BigInt(po.id),
        reason: null,
        note: null,
        userId: adminId,
      });
      expect(await rowOf(po.id)).toMatchObject({
        status: 'RECEIVED',
        received_by: adminId,
      });
      expect((await rowOf(po.id)).received_at).toBeInstanceOf(Date);
    });

    it('TC-REC-02 receives all lines for Store Staff with one movement per product', async () => {
      const products = [
        { product: await makeProduct(2), stock: 2, quantity: 4 },
        { product: await makeProduct(8), stock: 8, quantity: 12 },
        { product: await makeProduct(3), stock: 3, quantity: 7 },
      ];
      const po = await orderedPo(
        products.map(({ product, quantity }) => ({ productId: product.id, quantity })),
      );
      await as('mitu').post(`/api/purchase-orders/${po.id}/receive`).expect(200);

      const movements = await movementsOf(po.id);
      expect(movements).toHaveLength(3);
      for (const { product, stock, quantity } of products) {
        const row = movements.find((movement) => movement.productId === BigInt(product.id));
        expect(row).toMatchObject({
          type: 'RECEIPT',
          quantity,
          stockBefore: stock,
          stockAfter: stock + quantity,
          refType: 'PURCHASE_ORDER',
          refId: BigInt(po.id),
          userId: storeStaffId,
        });
        expect(
          (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(product.id) } })).stockQty,
        ).toBe(stock + quantity);
      }
    });

    it('TC-REC-03 leaves product prices unchanged and reconciles after receipt', async () => {
      const product = await makeProduct(50, '700.00');
      const po = await orderedPo([{ productId: product.id, quantity: 4, unitCost: 760 }]);
      await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(200);

      const after = await prisma.product.findUniqueOrThrow({
        where: { id: BigInt(product.id) },
      });
      expect(after.purchasePrice.toFixed(2)).toBe('700.00');
      expect(after.sellingPrice.toFixed(2)).toBe(product.sellingPrice);
      expect(after.stockQty).toBe(54);
      expect(await reconciliationMismatches([product.id])).toEqual([]);
    });

    it('receives a zero-stock product with stockBefore zero', async () => {
      const product = await makeProduct(0);
      const po = await orderedPo([{ productId: product.id, quantity: 3 }]);
      await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(200);

      expect(await movementsOf(po.id)).toMatchObject([
        {
          productId: BigInt(product.id),
          quantity: 3,
          stockBefore: 0,
          stockAfter: 3,
          userId: adminId,
        },
      ]);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(product.id) } })).stockQty,
      ).toBe(3);
    });

    it('receives goods after the product or supplier is deactivated', async () => {
      // BA answer is pending; use the default that the goods have already arrived.
      const product = await makeProduct(0);
      const productPo = await orderedPo([{ productId: product.id, quantity: 2 }]);
      await prisma.product.update({
        where: { id: BigInt(product.id) },
        data: { isActive: false },
      });
      await as('sadia').post(`/api/purchase-orders/${productPo.id}/receive`).expect(200);

      const otherSupplierId = await makeSupplier();
      const otherProduct = await makeProduct(0);
      const supplierPo = await orderedPo(
        [{ productId: otherProduct.id, quantity: 3 }],
        otherSupplierId,
      );
      await prisma.supplier.update({
        where: { id: BigInt(otherSupplierId) },
        data: { isActive: false },
      });
      await as('sadia').post(`/api/purchase-orders/${supplierPo.id}/receive`).expect(200);
      expect((await rowOf(productPo.id)).status).toBe('RECEIVED');
      expect((await rowOf(supplierPo.id)).status).toBe('RECEIVED');
    });
  });

  describe('wrong status and repeats', () => {
    it('refuses Draft and Cancelled POs without changing stock or movements', async () => {
      const draftProduct = await makeProduct(4);
      const draft = await createPo([{ productId: draftProduct.id, quantity: 2 }]);
      const draftResponse = await as('sadia')
        .post(`/api/purchase-orders/${draft.id}/receive`)
        .expect(409);
      expect(draftResponse.body.code).toBe('INVALID_TRANSITION');

      const cancelledProduct = await makeProduct(7);
      const cancelled = await orderedPo([{ productId: cancelledProduct.id, quantity: 3 }]);
      await as('sadia').post(`/api/purchase-orders/${cancelled.id}/cancel`).expect(200);
      const cancelledResponse = await as('sadia')
        .post(`/api/purchase-orders/${cancelled.id}/receive`)
        .expect(409);
      expect(cancelledResponse.body.code).toBe('INVALID_TRANSITION');

      expect((await rowOf(draft.id)).status).toBe('DRAFT');
      expect((await rowOf(cancelled.id)).status).toBe('CANCELLED');
      expect(await movementsOf(draft.id)).toEqual([]);
      expect(await movementsOf(cancelled.id)).toEqual([]);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(draftProduct.id) } }))
          .stockQty,
      ).toBe(4);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(cancelledProduct.id) } }))
          .stockQty,
      ).toBe(7);
    });

    it('receives a PO only once and keeps one movement per product', async () => {
      const product = await makeProduct(5);
      const po = await orderedPo([{ productId: product.id, quantity: 6 }]);
      await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(200);
      const second = await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(409);

      expect(second.body.code).toBe('ALREADY_RECEIVED');
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(product.id) } })).stockQty,
      ).toBe(11);
      const movements = await movementsOf(po.id);
      expect(movements).toHaveLength(1);
      expect(
        movements.filter((movement) => movement.productId === BigInt(product.id)),
      ).toHaveLength(1);
    });

    it('returns 404 for an unknown PO id', async () => {
      await as('sadia').post('/api/purchase-orders/9007199254740000/receive').expect(404);
    });

    it('returns 400 for malformed PO ids', async () => {
      for (const id of ['abc', '0', '-1', '1.5', '1.0', '1e0', '9223372036854775808']) {
        await as('sadia').post(`/api/purchase-orders/${id}/receive`).expect(400);
      }
    });
  });

  describe('concurrent receiving (IMS-22)', () => {
    // Holds the PO row lock until every request is queued behind it, so the requests truly overlap.
    // Without this gate they could run one after the other and the test would prove nothing.
    const race = async (poId: number, calls: { user: string; action: 'receive' | 'cancel' }[]) => {
      const blocker = new PrismaClient();
      const pending: Promise<request.Response>[] = [];
      try {
        await blocker.$transaction(
          async (tx) => {
            const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
            await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${BigInt(poId)} FOR UPDATE`;

            // Queued one at a time, so the first call in the list is the first to get the row
            for (const [index, { user, action }] of calls.entries()) {
              // Keep then(): supertest does not send the request until it is called
              pending.push(
                as(user)
                  .post(`/api/purchase-orders/${poId}/${action}`)
                  .then((response) => response),
              );

              const deadline = Date.now() + 5_000;
              let waiting = 0;
              while (waiting <= index && Date.now() < deadline) {
                await new Promise((resolve) => setTimeout(resolve, 20));
                // Sessions blocked by the gate, directly or by queueing behind another blocked one.
                // Not through the app's pool: the queued requests can be holding every connection
                const [row] = await blocker.$queryRaw<{ waiting: number }[]>`
                  WITH RECURSIVE queue(pid) AS (
                    SELECT ${pid}::int
                    UNION
                    SELECT a.pid FROM pg_stat_activity a
                    JOIN queue q ON q.pid = ANY(pg_blocking_pids(a.pid))
                  )
                  SELECT (COUNT(*) - 1)::int AS waiting FROM queue`;
                waiting = row.waiting;
              }
              expect(waiting, 'requests queued on the row lock').toBe(index + 1);
            }
          },
          { timeout: 15_000 },
        );
        // The lock is released by the commit above
        return await Promise.all(pending);
      } finally {
        // Also after a failed gate: the rollback has released the lock, so let every request finish
        await Promise.allSettled(pending);
        await blocker.$disconnect();
      }
    };

    const stockOf = async (id: number) =>
      (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(id) } })).stockQty;

    it.each([
      ['a double submit by one user', ['mitu', 'mitu']],
      ['two different users', ['mitu', 'sadia']],
      // One connection per queued request: CI's pool has 5
      ['a burst of four requests', ['mitu', 'sadia', 'mitu', 'sadia']],
    ])(
      'lets exactly one request succeed for %s',
      async (_label, users) => {
        const first = await makeProduct(10);
        const second = await makeProduct(20);
        const po = await orderedPo([
          { productId: first.id, quantity: 4 },
          { productId: second.id, quantity: 6 },
        ]);

        const responses = await race(
          po.id,
          users.map((user) => ({ user, action: 'receive' as const })),
        );

        const winners = responses.filter((response) => response.status === 200);
        const losers = responses.filter((response) => response.status !== 200);
        expect(winners).toHaveLength(1);
        expect(losers.map((response) => [response.status, response.body.code])).toEqual(
          Array(users.length - 1).fill([409, 'ALREADY_RECEIVED']),
        );

        expect(await stockOf(first.id)).toBe(14);
        expect(await stockOf(second.id)).toBe(26);
        // The order, the ledger and the response all name the same receiver
        const receiver = BigInt(winners[0].body.receivedBy);
        const receipt = { type: 'RECEIPT', refType: 'PURCHASE_ORDER', userId: receiver };
        const movements = await movementsOf(po.id);
        expect(movements).toHaveLength(2);
        expect(movements).toMatchObject([
          { ...receipt, productId: BigInt(first.id), quantity: 4, stockBefore: 10, stockAfter: 14 },
          {
            ...receipt,
            productId: BigInt(second.id),
            quantity: 6,
            stockBefore: 20,
            stockAfter: 26,
          },
        ]);
        expect(await rowOf(po.id)).toEqual({
          status: 'RECEIVED',
          received_by: receiver,
          received_at: expect.any(Date),
        });
        expect(await reconciliationMismatches([first.id, second.id])).toEqual([]);
      },
      30_000,
    );

    // Both orders of arrival, so neither outcome is left to chance
    it.each(['receive', 'cancel'] as const)(
      'keeps order, stock and ledger consistent when %s gets there first against its rival',
      async (winner) => {
        const product = await makeProduct(10);
        const po = await orderedPo([{ productId: product.id, quantity: 5 }]);
        const receive = { user: 'mitu', action: 'receive' as const };
        const cancel = { user: 'sadia', action: 'cancel' as const };

        const responses = await race(
          po.id,
          winner === 'receive' ? [receive, cancel] : [cancel, receive],
        );

        expect(responses.map((response) => response.status)).toEqual([200, 409]);
        expect(responses[1].body.code).toBe('INVALID_TRANSITION');
        const received = winner === 'receive';
        expect(await rowOf(po.id)).toEqual({
          status: received ? 'RECEIVED' : 'CANCELLED',
          received_by: received ? storeStaffId : null,
          received_at: received ? expect.any(Date) : null,
        });
        expect(await stockOf(product.id)).toBe(received ? 15 : 10);
        const movements = await movementsOf(po.id);
        expect(movements).toHaveLength(received ? 1 : 0);
        expect(movements).toMatchObject(
          received
            ? [
                {
                  type: 'RECEIPT',
                  quantity: 5,
                  stockBefore: 10,
                  stockAfter: 15,
                  userId: storeStaffId,
                },
              ]
            : [],
        );
        expect(await reconciliationMismatches([product.id])).toEqual([]);
      },
      30_000,
    );
  });

  describe('atomic rollback and overflow', () => {
    it('TC-REC-04 rolls back earlier line updates and movements when a later insert fails', async () => {
      const first = await makeProduct(10);
      const second = await makeProduct(20);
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
              RAISE EXCEPTION 'IMS-21 receive rollback test failure';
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

      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(first.id) } })).stockQty,
      ).toBe(10);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(second.id) } })).stockQty,
      ).toBe(20);
      expect(await movementsOf(po.id)).toEqual([]);
      expect(await rowOf(po.id)).toMatchObject({
        status: 'ORDERED',
        received_by: null,
        received_at: null,
      });

      await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(200);
    }, 30_000);

    it('maps stock overflow to 422 without changing the Ordered PO', async () => {
      const product = await makeProduct(1);
      // These values exceed the stock integer limit while keeping the PO total within Decimal(12,2).
      const po = await orderedPo([{ productId: product.id, quantity: 2147483647, unitCost: 0.01 }]);
      const response = await as('sadia').post(`/api/purchase-orders/${po.id}/receive`).expect(422);

      expect(response.body.code).toBe('STOCK_QUANTITY_TOO_LARGE');
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: BigInt(product.id) } })).stockQty,
      ).toBe(1);
      expect(await movementsOf(po.id)).toEqual([]);
      expect(await rowOf(po.id)).toMatchObject({
        status: 'ORDERED',
        received_by: null,
        received_at: null,
      });
    });
  });

  describe('reconciliation', () => {
    it('keeps every fixture product stock equal to its append-only ledger', async () => {
      expect(await reconciliationMismatches(productIds)).toEqual([]);
    });
  });
});
