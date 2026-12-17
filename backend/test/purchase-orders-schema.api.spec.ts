import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

type PurchaseOrderStatus = 'DRAFT' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';

const STATUSES: PurchaseOrderStatus[] = ['DRAFT', 'ORDERED', 'RECEIVED', 'CANCELLED'];

const STATUS_PAIRS: {
  from: PurchaseOrderStatus;
  to: PurchaseOrderStatus;
  allowed: boolean;
}[] = [
  { from: 'DRAFT', to: 'DRAFT', allowed: false },
  { from: 'DRAFT', to: 'ORDERED', allowed: true },
  { from: 'DRAFT', to: 'RECEIVED', allowed: false },
  { from: 'DRAFT', to: 'CANCELLED', allowed: true },
  { from: 'ORDERED', to: 'DRAFT', allowed: false },
  { from: 'ORDERED', to: 'ORDERED', allowed: false },
  { from: 'ORDERED', to: 'RECEIVED', allowed: true },
  { from: 'ORDERED', to: 'CANCELLED', allowed: true },
  { from: 'RECEIVED', to: 'DRAFT', allowed: false },
  { from: 'RECEIVED', to: 'ORDERED', allowed: false },
  { from: 'RECEIVED', to: 'RECEIVED', allowed: false },
  { from: 'RECEIVED', to: 'CANCELLED', allowed: false },
  { from: 'CANCELLED', to: 'DRAFT', allowed: false },
  { from: 'CANCELLED', to: 'ORDERED', allowed: false },
  { from: 'CANCELLED', to: 'RECEIVED', allowed: false },
  { from: 'CANCELLED', to: 'CANCELLED', allowed: false },
];

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

describe('Purchase order database rules (IMS-18 part 3)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let adminId: bigint;
  let supplierId: bigint;
  let alternateSupplierId: bigint;
  let categoryId: number;
  let productIds: bigint[] = [];

  const runId = randomBytes(3).readUIntBE(0, 3).toString(36).toUpperCase().padStart(5, '0');
  const PREFIX = `IMS18${runId}`;
  let poNumberCounter = 0;

  const nextPoNumber = () => {
    if (poNumberCounter >= 36 ** 4) {
      throw new Error('IMS-18 test fixture PO number capacity exceeded');
    }
    return `${PREFIX}${(poNumberCounter++).toString(36).toUpperCase().padStart(4, '0')}`;
  };

  const expectDatabaseError = async (operation: () => Promise<unknown>, message: string) => {
    let caughtMessage: string | undefined;
    try {
      await operation();
    } catch (error) {
      caughtMessage = errorMessage(error);
    }
    expect(caughtMessage).toContain(message);
  };

  const expectPoNumberConstraintError = async (operation: () => Promise<unknown>) => {
    let caughtMessage: string | undefined;
    try {
      await operation();
    } catch (error) {
      caughtMessage = errorMessage(error);
    }
    expect(caughtMessage).toMatch(
      /purchase_orders_po_number_not_blank|check constraint|check_violation|23514/i,
    );
  };

  const addLine = async (poId: bigint, productId: bigint, quantity: number, unitCost: string) => {
    await prisma.$executeRaw`
      INSERT INTO "purchase_order_lines" ("po_id", "product_id", "quantity", "unit_cost")
      VALUES (${poId}, ${productId}, ${quantity}, ${unitCost}::numeric)
    `;
  };

  const storedTotal = async (poId: bigint): Promise<string> => {
    const rows = await prisma.$queryRaw<{ total: string }[]>`
      SELECT "total"::text AS "total"
      FROM "purchase_orders"
      WHERE "id" = ${poId}
    `;
    return rows[0].total;
  };

  const lineCount = async (poId: bigint): Promise<number> => {
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS "count"
      FROM "purchase_order_lines"
      WHERE "po_id" = ${poId}
    `;
    return rows[0].count;
  };

  const statusOf = async (poId: bigint): Promise<PurchaseOrderStatus> => {
    const rows = await prisma.$queryRaw<{ status: PurchaseOrderStatus }[]>`
      SELECT "status"
      FROM "purchase_orders"
      WHERE "id" = ${poId}
    `;
    return rows[0].status;
  };

  const headerSnapshot = async (poId: bigint) => {
    const rows = await prisma.$queryRaw<
      {
        supplier_id: string;
        order_date: string;
        expected_date: string | null;
        po_number: string;
        status: PurchaseOrderStatus;
      }[]
    >`
      SELECT "supplier_id"::text AS "supplier_id",
             "order_date"::text AS "order_date",
             "expected_date"::text AS "expected_date",
             "po_number"::text AS "po_number",
             "status"
      FROM "purchase_orders"
      WHERE "id" = ${poId}
    `;
    return rows[0];
  };

  const purchaseOrderSnapshot = async (poId: bigint): Promise<unknown> => {
    const rows = await prisma.$queryRaw<{ snapshot: unknown }[]>`
      SELECT to_jsonb(po) AS "snapshot"
      FROM "purchase_orders" AS po
      WHERE po."id" = ${poId}
    `;
    return rows[0].snapshot;
  };

  const updateStatus = async (poId: bigint, from: PurchaseOrderStatus, to: PurchaseOrderStatus) => {
    if (to === 'RECEIVED') {
      await prisma.$executeRaw`
        UPDATE "purchase_orders"
        SET "status" = ${to}, "received_at" = now(), "received_by" = ${adminId}
        WHERE "id" = ${poId}
      `;
    } else if (from === 'RECEIVED') {
      await prisma.$executeRaw`
        UPDATE "purchase_orders"
        SET "status" = ${to}, "received_at" = NULL, "received_by" = NULL
        WHERE "id" = ${poId}
      `;
    } else {
      await prisma.$executeRaw`
        UPDATE "purchase_orders"
        SET "status" = ${to}
        WHERE "id" = ${poId}
      `;
    }
  };

  const transitionFromDraft = async (poId: bigint, status: PurchaseOrderStatus) => {
    if (status === 'ORDERED' || status === 'RECEIVED') {
      await updateStatus(poId, 'DRAFT', 'ORDERED');
      if (status === 'RECEIVED') {
        await updateStatus(poId, 'ORDERED', 'RECEIVED');
      }
    } else if (status === 'CANCELLED') {
      await updateStatus(poId, 'DRAFT', 'CANCELLED');
    }
  };

  const createDraftPurchaseOrder = async (suppliedTotal = '0'): Promise<bigint> => {
    const rows = await prisma.$queryRaw<{ id: bigint }[]>`
      INSERT INTO "purchase_orders"
        ("po_number", "supplier_id", "status", "order_date", "total",
         "received_by", "received_at", "created_by")
      VALUES
        (${nextPoNumber()}, ${supplierId}, 'DRAFT', CURRENT_DATE, ${suppliedTotal}::numeric,
         NULL, NULL, ${adminId})
      RETURNING "id"
    `;
    return rows[0].id;
  };

  const createPurchaseOrder = async (
    status: PurchaseOrderStatus = 'DRAFT',
    suppliedTotal = '0',
  ): Promise<bigint> => {
    const poId = await createDraftPurchaseOrder(suppliedTotal);
    await transitionFromDraft(poId, status);
    return poId;
  };

  const createPurchaseOrderWithLines = async (
    status: PurchaseOrderStatus,
    lines: { productId: bigint; quantity: number; unitCost: string }[],
  ): Promise<bigint> => {
    const poId = await createDraftPurchaseOrder();
    for (const line of lines) {
      await addLine(poId, line.productId, line.quantity, line.unitCost);
    }
    await transitionFromDraft(poId, status);
    return poId;
  };

  const lineSnapshots = async (poId: bigint) =>
    prisma.$queryRaw<{ id: bigint; product_id: bigint; quantity: number; unit_cost: string }[]>`
      SELECT "id", "product_id", "quantity", "unit_cost"::text AS "unit_cost"
      FROM "purchase_order_lines"
      WHERE "po_id" = ${poId}
      ORDER BY "product_id"
    `;

  const totalMatchesLines = async (poId: bigint): Promise<boolean> => {
    const rows = await prisma.$queryRaw<{ matches: boolean }[]>`
      SELECT po."total" = COALESCE(
        (SELECT SUM(pol."line_total")
         FROM "purchase_order_lines" pol
         WHERE pol."po_id" = po."id"),
        0
      ) AS "matches"
      FROM "purchase_orders" po
      WHERE po."id" = ${poId}
    `;
    return rows[0].matches;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const admin = await prisma.user.findFirst({
      where: { isActive: true, role: { name: 'Administrator' } },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    if (!admin) {
      throw new Error('IMS-18 API test requires an existing active Administrator user');
    }
    adminId = admin.id;

    const category = await prisma.category.create({
      data: { name: `${PREFIX} category`, createdBy: adminId },
    });
    categoryId = category.id;

    const phoneSuffix = String(randomBytes(4).readUInt32BE(0) % 100000000).padStart(8, '0');
    const supplier = await prisma.supplier.create({
      data: {
        name: `${PREFIX} supplier`,
        phone: `018${phoneSuffix}`,
        createdBy: adminId,
      },
    });
    supplierId = supplier.id;
    const alternateSupplier = await prisma.supplier.create({
      data: {
        name: `${PREFIX} alternate supplier`,
        phone: `019${phoneSuffix}`,
        createdBy: adminId,
      },
    });
    alternateSupplierId = alternateSupplier.id;

    for (let index = 1; index <= 8; index += 1) {
      const product = await prisma.product.create({
        data: {
          sku: `${PREFIX}-P${index}`,
          name: `${PREFIX} product ${index}`,
          categoryId,
          purchasePrice: '700.00',
          sellingPrice: '950.00',
          createdBy: adminId,
        },
      });
      productIds.push(product.id);
    }
  }, 30000);

  afterAll(async () => {
    if (!prisma) {
      await app?.close();
      return;
    }

    const cleanupFailures: string[] = [];
    try {
      try {
        await prisma.purchaseOrder.deleteMany({ where: { poNumber: { startsWith: PREFIX } } });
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
        'category',
        () => prisma.category.deleteMany({ where: { name: { startsWith: PREFIX } } }),
        () =>
          prisma.category.updateMany({
            where: { name: { startsWith: PREFIX } },
            data: { isActive: false },
          }),
      );
      await cleanupMasterData(
        'supplier',
        () => prisma.supplier.deleteMany({ where: { name: { startsWith: PREFIX } } }),
        () =>
          prisma.supplier.updateMany({
            where: { name: { startsWith: PREFIX } },
            data: { isActive: false },
          }),
      );

      const remaining = await prisma.$queryRaw<
        {
          purchase_orders: number;
          purchase_order_lines: number;
          stock_movements: number;
          products: number;
          categories: number;
          suppliers: number;
        }[]
      >`
        SELECT
          (SELECT count(*)::int FROM "purchase_orders"
           WHERE "po_number" LIKE ${`${PREFIX}%`}) AS "purchase_orders",
          (SELECT count(*)::int FROM "purchase_order_lines" pol
           JOIN "purchase_orders" po ON po."id" = pol."po_id"
           WHERE po."po_number" LIKE ${`${PREFIX}%`}) AS "purchase_order_lines",
          (SELECT count(*)::int FROM "stock_movements" sm
           LEFT JOIN "products" p ON p."id" = sm."product_id"
           WHERE p."sku" LIKE ${`${PREFIX}%`}
              OR (sm."ref_type" = 'PURCHASE_ORDER' AND sm."ref_id" IN
                  (SELECT "id" FROM "purchase_orders"
                   WHERE "po_number" LIKE ${`${PREFIX}%`}))) AS "stock_movements",
          (SELECT count(*)::int FROM "products" WHERE "sku" LIKE ${`${PREFIX}%`}) AS "products",
          (SELECT count(*)::int FROM "categories" WHERE "name" LIKE ${`${PREFIX}%`}) AS "categories",
          (SELECT count(*)::int FROM "suppliers" WHERE "name" LIKE ${`${PREFIX}%`}) AS "suppliers"
      `;
      expect(remaining[0]).toEqual({
        purchase_orders: 0,
        purchase_order_lines: 0,
        stock_movements: 0,
        products: 0,
        categories: 0,
        suppliers: 0,
      });
      expect(cleanupFailures).toEqual([]);
    } finally {
      await app?.close();
    }
  });

  it('stores zero when a purchase order is inserted with a supplied total and no lines', async () => {
    const poId = await createPurchaseOrder('DRAFT', '999');
    expect(await storedTotal(poId)).toBe('0.00');
  });

  it('recomputes the total from inserted line totals', async () => {
    const poId = await createPurchaseOrder();
    await addLine(poId, productIds[0], 50, '700.00');
    await addLine(poId, productIds[1], 3, '950.00');
    expect(await storedTotal(poId)).toBe('37850.00');
  });

  it('recomputes after quantity and unit-cost updates, then line and all-line deletes', async () => {
    const poId = await createPurchaseOrder();
    await addLine(poId, productIds[0], 2, '100.00');
    await addLine(poId, productIds[1], 3, '200.00');

    const firstLine = await prisma.$queryRaw<{ id: bigint }[]>`
      SELECT "id" FROM "purchase_order_lines"
      WHERE "po_id" = ${poId} AND "product_id" = ${productIds[0]}
    `;
    const secondLine = await prisma.$queryRaw<{ id: bigint }[]>`
      SELECT "id" FROM "purchase_order_lines"
      WHERE "po_id" = ${poId} AND "product_id" = ${productIds[1]}
    `;

    await prisma.$executeRaw`
      UPDATE "purchase_order_lines" SET "quantity" = 5 WHERE "id" = ${firstLine[0].id}
    `;
    expect(await storedTotal(poId)).toBe('1100.00');

    await prisma.$executeRaw`
      UPDATE "purchase_order_lines" SET "unit_cost" = 250 WHERE "id" = ${secondLine[0].id}
    `;
    expect(await storedTotal(poId)).toBe('1250.00');

    await prisma.$executeRaw`DELETE FROM "purchase_order_lines" WHERE "id" = ${firstLine[0].id}`;
    expect(await storedTotal(poId)).toBe('750.00');

    await prisma.$executeRaw`DELETE FROM "purchase_order_lines" WHERE "po_id" = ${poId}`;
    expect(await storedTotal(poId)).toBe('0.00');
  });

  it.each(['ORDERED', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects line changes while a purchase order is %s without changing its total or lines',
    async (status) => {
      const poId = await createPurchaseOrderWithLines(status, [
        { productId: productIds[0], quantity: 2, unitCost: '35.00' },
      ]);
      const beforeLines = await lineSnapshots(poId);
      const beforeTotal = await storedTotal(poId);
      const lineId = beforeLines[0].id;

      const expectUnchanged = async () => {
        expect(await storedTotal(poId)).toBe(beforeTotal);
        expect(await lineSnapshots(poId)).toEqual(beforeLines);
      };

      await expectDatabaseError(
        () => addLine(poId, productIds[1], 3, '20.00'),
        'Purchase order lines can only be changed while the order is DRAFT',
      );
      await expectUnchanged();

      await expectDatabaseError(
        () =>
          prisma.$executeRaw`
            UPDATE "purchase_order_lines" SET "quantity" = 9 WHERE "id" = ${lineId}
          `,
        'Purchase order lines can only be changed while the order is DRAFT',
      );
      await expectUnchanged();

      await expectDatabaseError(
        () =>
          prisma.$executeRaw`
            UPDATE "purchase_order_lines" SET "unit_cost" = 99 WHERE "id" = ${lineId}
          `,
        'Purchase order lines can only be changed while the order is DRAFT',
      );
      await expectUnchanged();

      await expectDatabaseError(
        () => prisma.$executeRaw`DELETE FROM "purchase_order_lines" WHERE "id" = ${lineId}`,
        'Purchase order lines can only be changed while the order is DRAFT',
      );
      await expectUnchanged();
    },
  );

  it('recomputes both purchase-order totals when a line moves between orders', async () => {
    const fromPoId = await createPurchaseOrder();
    const toPoId = await createPurchaseOrder();
    await addLine(fromPoId, productIds[0], 2, '10.00');
    await addLine(toPoId, productIds[1], 3, '30.00');

    const line = await prisma.$queryRaw<{ id: bigint }[]>`
      SELECT "id" FROM "purchase_order_lines"
      WHERE "po_id" = ${fromPoId} AND "product_id" = ${productIds[0]}
    `;
    await prisma.$executeRaw`
      UPDATE "purchase_order_lines" SET "po_id" = ${toPoId} WHERE "id" = ${line[0].id}
    `;

    expect(await storedTotal(fromPoId)).toBe('0.00');
    expect(await storedTotal(toPoId)).toBe('110.00');
  });

  it('rejects moving a line from DRAFT to ORDERED and preserves both totals', async () => {
    const fromPoId = await createPurchaseOrderWithLines('DRAFT', [
      { productId: productIds[0], quantity: 2, unitCost: '10.00' },
    ]);
    const toPoId = await createPurchaseOrderWithLines('ORDERED', [
      { productId: productIds[1], quantity: 3, unitCost: '30.00' },
    ]);
    const line = await prisma.$queryRaw<{ id: bigint }[]>`
      SELECT "id" FROM "purchase_order_lines"
      WHERE "po_id" = ${fromPoId} AND "product_id" = ${productIds[0]}
    `;
    const fromTotal = await storedTotal(fromPoId);
    const toTotal = await storedTotal(toPoId);

    await expectDatabaseError(
      () =>
        prisma.$executeRaw`
          UPDATE "purchase_order_lines" SET "po_id" = ${toPoId} WHERE "id" = ${line[0].id}
        `,
      'Purchase order lines can only be changed while the order is DRAFT',
    );

    expect(await storedTotal(fromPoId)).toBe(fromTotal);
    expect(await storedTotal(toPoId)).toBe(toTotal);
  });

  it('rejects moving a line from ORDERED to DRAFT and preserves both totals', async () => {
    const fromPoId = await createPurchaseOrderWithLines('ORDERED', [
      { productId: productIds[0], quantity: 2, unitCost: '10.00' },
    ]);
    const toPoId = await createPurchaseOrderWithLines('DRAFT', [
      { productId: productIds[1], quantity: 3, unitCost: '30.00' },
    ]);
    const line = await prisma.$queryRaw<{ id: bigint }[]>`
      SELECT "id" FROM "purchase_order_lines"
      WHERE "po_id" = ${fromPoId} AND "product_id" = ${productIds[0]}
    `;
    const fromTotal = await storedTotal(fromPoId);
    const toTotal = await storedTotal(toPoId);

    await expectDatabaseError(
      () =>
        prisma.$executeRaw`
          UPDATE "purchase_order_lines" SET "po_id" = ${toPoId} WHERE "id" = ${line[0].id}
        `,
      'Purchase order lines can only be changed while the order is DRAFT',
    );

    expect(await storedTotal(fromPoId)).toBe(fromTotal);
    expect(await storedTotal(toPoId)).toBe(toTotal);
  });

  it('rejects a duplicate product line and leaves the purchase-order total unchanged', async () => {
    const poId = await createPurchaseOrder();
    await addLine(poId, productIds[0], 2, '35.00');
    const before = await storedTotal(poId);

    // Prisma's raw error shows the key columns (code 23505), not the constraint name.
    await expectDatabaseError(
      () => addLine(poId, productIds[0], 4, '90.00'),
      'Key (po_id, product_id)',
    );

    expect(await storedTotal(poId)).toBe(before);
  });

  it('rejects a direct total update and preserves the stored total', async () => {
    const poId = await createPurchaseOrder();
    await addLine(poId, productIds[0], 2, '35.00');
    const before = await storedTotal(poId);

    await expectDatabaseError(
      () => prisma.$executeRaw`UPDATE "purchase_orders" SET "total" = 999 WHERE "id" = ${poId}`,
      'purchase_orders.total is maintained from purchase_order_lines',
    );

    expect(await storedTotal(poId)).toBe(before);
  });

  it.each(STATUS_PAIRS)('handles status transition $from -> $to', async ({ from, to, allowed }) => {
    const poId = await createPurchaseOrder(from);

    if (allowed) {
      await updateStatus(poId, from, to);
      expect(await statusOf(poId)).toBe(to);
    } else {
      await expectDatabaseError(
        () => updateStatus(poId, from, to),
        'Invalid purchase order status change',
      );
      expect(await statusOf(poId)).toBe(from);
    }
  });

  it('keeps RECEIVED and CANCELLED purchase orders immutable for every status target', async () => {
    for (const startingStatus of ['RECEIVED', 'CANCELLED'] as const) {
      const poId = await createPurchaseOrder(startingStatus);
      for (const targetStatus of STATUSES) {
        await expectDatabaseError(
          () => updateStatus(poId, startingStatus, targetStatus),
          'Invalid purchase order status change',
        );
        expect(await statusOf(poId)).toBe(startingStatus);
      }
    }
  });

  it.each(['ORDERED', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects changes to every header field while a purchase order is %s',
    async (status) => {
      const poId = await createPurchaseOrder(status);
      const before = await purchaseOrderSnapshot(poId);
      const updates = [
        {
          field: 'supplier_id',
          run: () => prisma.$executeRaw`
            UPDATE "purchase_orders"
            SET "supplier_id" = ${alternateSupplierId}
            WHERE "id" = ${poId}
          `,
        },
        {
          field: 'order_date',
          run: () => prisma.$executeRaw`
            UPDATE "purchase_orders"
            SET "order_date" = "order_date" + 1
            WHERE "id" = ${poId}
          `,
        },
        {
          field: 'expected_date',
          run: () => prisma.$executeRaw`
            UPDATE "purchase_orders"
            SET "expected_date" = CURRENT_DATE + 1
            WHERE "id" = ${poId}
          `,
        },
        {
          field: 'po_number',
          run: () => prisma.$executeRaw`
            UPDATE "purchase_orders"
            SET "po_number" = ${nextPoNumber()}::char(14)
            WHERE "id" = ${poId}
          `,
        },
      ];

      for (const update of updates) {
        await expectDatabaseError(
          update.run,
          'Purchase order header fields can only be changed while the order is DRAFT',
        );
        expect(await purchaseOrderSnapshot(poId), update.field).toEqual(before);
      }
    },
  );

  it('allows same-value header updates on a non-DRAFT order', async () => {
    const poId = await createPurchaseOrder('ORDERED');
    const before = await headerSnapshot(poId);

    await prisma.$executeRaw`
      UPDATE "purchase_orders"
      SET "order_date" = "order_date"
      WHERE "id" = ${poId}
    `;

    expect(await headerSnapshot(poId)).toEqual(before);
  });

  it('allows DRAFT orders to change all header fields', async () => {
    const poId = await createDraftPurchaseOrder();
    const newPoNumber = nextPoNumber();
    const before = await headerSnapshot(poId);

    await prisma.$executeRaw`
      UPDATE "purchase_orders"
      SET "supplier_id" = ${alternateSupplierId},
          "order_date" = "order_date" + 1,
          "expected_date" = CURRENT_DATE + 2,
          "po_number" = ${newPoNumber}::char(14)
      WHERE "id" = ${poId}
    `;

    const updated = await headerSnapshot(poId);
    expect(updated.supplier_id).toBe(alternateSupplierId.toString());
    expect(updated.order_date).not.toBe(before.order_date);
    expect(updated.expected_date).not.toBeNull();
    expect(updated.expected_date).not.toBe(before.expected_date);
    expect(updated.po_number).toBe(newPoNumber);
    expect(updated.po_number).not.toBe(before.po_number);
    expect(updated.status).toBe('DRAFT');
  });

  it('allows a DRAFT header update with transition to ORDERED, then locks the header', async () => {
    const poId = await createDraftPurchaseOrder();

    await prisma.$executeRaw`
      UPDATE "purchase_orders"
      SET "expected_date" = CURRENT_DATE + 2,
          "status" = 'ORDERED'
      WHERE "id" = ${poId}
    `;

    expect(await statusOf(poId)).toBe('ORDERED');
    const before = await purchaseOrderSnapshot(poId);
    expect((await headerSnapshot(poId)).expected_date).not.toBeNull();
    await expectDatabaseError(
      () => prisma.$executeRaw`
        UPDATE "purchase_orders"
        SET "expected_date" = "expected_date" + 1
        WHERE "id" = ${poId}
      `,
      'Purchase order header fields can only be changed while the order is DRAFT',
    );
    expect(await purchaseOrderSnapshot(poId)).toEqual(before);
  });

  it.each(['', ' '.repeat(14)])(
    'rejects a blank po_number (%s) on INSERT and DRAFT UPDATE',
    async (blankPoNumber) => {
      await expectPoNumberConstraintError(
        () => prisma.$executeRaw`
          INSERT INTO "purchase_orders"
            ("po_number", "supplier_id", "status", "order_date", "created_by")
          VALUES
            (${blankPoNumber}::char(14), ${supplierId}, 'DRAFT', CURRENT_DATE, ${adminId})
        `,
      );

      const poId = await createDraftPurchaseOrder();
      const before = await purchaseOrderSnapshot(poId);
      await expectPoNumberConstraintError(
        () => prisma.$executeRaw`
          UPDATE "purchase_orders"
          SET "po_number" = ${blankPoNumber}::char(14)
          WHERE "id" = ${poId}
        `,
      );
      expect(await purchaseOrderSnapshot(poId)).toEqual(before);
    },
  );

  it('allows exactly one of two concurrent ORDERED to RECEIVED updates', async () => {
    const poId = await createPurchaseOrder('ORDERED');
    const firstConnection = new PrismaClient();
    const secondConnection = new PrismaClient();

    try {
      await Promise.all([firstConnection.$connect(), secondConnection.$connect()]);
      const results = await Promise.allSettled([
        firstConnection.$executeRaw`
          UPDATE "purchase_orders"
          SET "status" = 'RECEIVED', "received_at" = now(), "received_by" = ${adminId}
          WHERE "id" = ${poId}
        `,
        secondConnection.$executeRaw`
          UPDATE "purchase_orders"
          SET "status" = 'RECEIVED', "received_at" = now(), "received_by" = ${adminId}
          WHERE "id" = ${poId}
        `,
      ]);

      const fulfilled = results.filter((result) => result.status === 'fulfilled');
      const rejected = results.find((result) => result.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toBeDefined();
      if (rejected?.status === 'rejected') {
        expect(errorMessage(rejected.reason)).toContain('Invalid purchase order status change');
      }
      expect(await statusOf(poId)).toBe('RECEIVED');
    } finally {
      await Promise.all([firstConnection.$disconnect(), secondConnection.$disconnect()]);
    }
  });

  it('serializes eight concurrent line inserts on one DRAFT purchase order for three rounds', async () => {
    const concurrentProductIds = productIds.slice(0, 8);

    for (let round = 0; round < 3; round += 1) {
      const poId = await createDraftPurchaseOrder();
      const connections = concurrentProductIds.map(() => new PrismaClient());

      try {
        await Promise.all(connections.map((connection) => connection.$connect()));
        const results = await Promise.allSettled(
          connections.map(
            (connection, index) => connection.$executeRaw`
              INSERT INTO "purchase_order_lines" ("po_id", "product_id", "quantity", "unit_cost")
              VALUES (
                ${poId}, ${concurrentProductIds[index]}, ${index + 1}, ${(index + 10).toFixed(2)}::numeric
              )
            `,
          ),
        );
        const failures = results.filter(
          (result): result is PromiseRejectedResult => result.status === 'rejected',
        );

        for (const failure of failures) {
          const message = errorMessage(failure.reason);
          expect(message.toLowerCase()).not.toContain('deadlock');
          expect(message).not.toContain('40P01');
        }
        expect(failures).toEqual([]);
        expect(await lineCount(poId)).toBe(8);
        expect(await totalMatchesLines(poId)).toBe(true);
      } finally {
        await Promise.all(connections.map((connection) => connection.$disconnect()));
      }
    }
  });

  it('keeps a concurrent DRAFT line insert and ORDERED transition consistent for five rounds', async () => {
    for (let round = 0; round < 5; round += 1) {
      const poId = await createDraftPurchaseOrder();
      const insertConnection = new PrismaClient();
      const statusConnection = new PrismaClient();

      try {
        await Promise.all([insertConnection.$connect(), statusConnection.$connect()]);
        const results = await Promise.allSettled([
          insertConnection.$executeRaw`
            INSERT INTO "purchase_order_lines" ("po_id", "product_id", "quantity", "unit_cost")
            VALUES (${poId}, ${productIds[round]}, 2, 45.00)
          `,
          statusConnection.$executeRaw`
            UPDATE "purchase_orders" SET "status" = 'ORDERED' WHERE "id" = ${poId}
          `,
        ]);

        for (const result of results) {
          if (result.status === 'rejected') {
            const message = errorMessage(result.reason);
            expect(message.toLowerCase()).not.toContain('deadlock');
            expect(message).not.toContain('40P01');
          }
        }
        expect(results[1].status).toBe('fulfilled');
        if (results[0].status === 'rejected') {
          expect(errorMessage(results[0].reason)).toContain(
            'Purchase order lines can only be changed while the order is DRAFT',
          );
        }

        expect(await statusOf(poId)).toBe('ORDERED');
        const lines = await lineSnapshots(poId);
        expect(lines.length).toBeLessThanOrEqual(1);
        if (lines.length === 1) {
          expect(lines[0].product_id).toBe(productIds[round]);
          expect(lines[0].quantity).toBe(2);
        }
        expect(await totalMatchesLines(poId)).toBe(true);

        const beforeTotal = await storedTotal(poId);
        await expectDatabaseError(
          () => addLine(poId, productIds[7], 1, '12.00'),
          'Purchase order lines can only be changed while the order is DRAFT',
        );
        expect(await storedTotal(poId)).toBe(beforeTotal);
        expect(await lineSnapshots(poId)).toEqual(lines);
      } finally {
        await Promise.all([insertConnection.$disconnect(), statusConnection.$disconnect()]);
      }
    }
  });

  it('deletes a purchase order and its lines through the database cascade', async () => {
    const poId = await createPurchaseOrder();
    await addLine(poId, productIds[0], 2, '35.00');
    await addLine(poId, productIds[1], 3, '50.00');

    await prisma.$executeRaw`DELETE FROM "purchase_orders" WHERE "id" = ${poId}`;

    expect(await lineCount(poId)).toBe(0);
    const remaining = await prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS "count" FROM "purchase_orders" WHERE "id" = ${poId}
    `;
    expect(remaining[0].count).toBe(0);
  });

  it('deletes an ORDERED purchase order and its lines through the database cascade', async () => {
    const poId = await createPurchaseOrderWithLines('ORDERED', [
      { productId: productIds[0], quantity: 2, unitCost: '35.00' },
      { productId: productIds[1], quantity: 3, unitCost: '50.00' },
    ]);

    await prisma.$executeRaw`DELETE FROM "purchase_orders" WHERE "id" = ${poId}`;

    expect(await lineCount(poId)).toBe(0);
    const remaining = await prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS "count" FROM "purchase_orders" WHERE "id" = ${poId}
    `;
    expect(remaining[0].count).toBe(0);
  });

  it('finds every non-fixture purchase order total equal to the sum of its lines', async () => {
    const mismatches = await prisma.$queryRaw<
      { po_number: string; total: string; line_total: string }[]
    >`
      SELECT po."po_number", po."total"::text AS "total",
             COALESCE(SUM(pol."line_total"), 0)::text AS "line_total"
      FROM "purchase_orders" po
      LEFT JOIN "purchase_order_lines" pol ON pol."po_id" = po."id"
      WHERE po."po_number" NOT LIKE ${`${PREFIX}%`}
      GROUP BY po."id"
      HAVING po."total" <> COALESCE(SUM(pol."line_total"), 0)
    `;
    expect(mismatches).toEqual([]);
  });
});
