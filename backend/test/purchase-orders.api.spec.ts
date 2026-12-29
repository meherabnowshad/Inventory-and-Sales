import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

// IMS-19 | FR-PO-01 to FR-PO-04: create and edit draft purchase orders, order and cancel them
describe('Purchase orders API (IMS-19)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tokens: Record<string, string> = {};
  const runId = randomBytes(3).readUIntBE(0, 3).toString(36).toUpperCase().padStart(5, '0');
  const PREFIX = `QA-PO${runId}`;
  const phoneSuffix = String(randomBytes(4).readUInt32BE(0) % 100000000).padStart(8, '0');
  let adminId: bigint;
  let categoryId: number;
  let supplierId: number;
  let secondSupplierId: number;
  let inactiveSupplierId: number;
  let productA: number;
  let productB: number;
  let productC: number;
  let inactiveProductId: number;
  // Every purchase order the tests create, removed in afterAll
  const createdIds: number[] = [];

  const as = (user: string) => ({
    get: (url: string) =>
      request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${tokens[user]}`),
    post: (url: string) =>
      request(app.getHttpServer()).post(url).set('Authorization', `Bearer ${tokens[user]}`),
    patch: (url: string) =>
      request(app.getHttpServer()).patch(url).set('Authorization', `Bearer ${tokens[user]}`),
  });

  // Valid body for POST /api/purchase-orders, each test changes what it needs
  const body = (over: Record<string, unknown> = {}) => ({
    supplierId,
    orderDate: '2026-12-28',
    expectedDate: '2027-01-05',
    lines: [
      { productId: productA, quantity: 50, unitCost: 700 },
      { productId: productB, quantity: 2, unitCost: 12.5 },
    ],
    ...over,
  });

  // Creates a draft as Store Staff and remembers its id for cleanup
  const createPo = async (over: Record<string, unknown> = {}) => {
    const res = await as('mitu').post('/api/purchase-orders').send(body(over)).expect(201);
    createdIds.push(res.body.id);
    return res.body;
  };

  // Counts only the POs of this file's suppliers: other test files write purchase orders at the same time
  const mineCount = () =>
    prisma.purchaseOrder.count({
      where: { supplierId: { in: [supplierId, secondSupplierId, inactiveSupplierId].map(BigInt) } },
    });

  const rowOf = async (id: number) => {
    const rows = await prisma.$queryRaw<
      { status: string; total: string; lines: number; po_number: string }[]
    >`
      SELECT status, total::text AS total, po_number,
             (SELECT count(*)::int FROM purchase_order_lines WHERE po_id = ${BigInt(id)}) AS lines
      FROM purchase_orders WHERE id = ${BigInt(id)}`;
    return rows[0];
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

    for (const user of ['sadia', 'rafi', 'mitu']) {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ usernameOrEmail: user, password: 'Smart@1234' });
      tokens[user] = res.body.accessToken;
      expect(tokens[user]).toBeTruthy();
    }

    const admin = await prisma.user.findFirstOrThrow({
      where: { username: 'sadia' },
      select: { id: true },
    });
    adminId = admin.id;
    categoryId = (
      await prisma.category.create({ data: { name: `${PREFIX} cat`, createdBy: adminId } })
    ).id;
    const makeSupplier = async (name: string, phone: string, isActive: boolean) =>
      Number(
        (await prisma.supplier.create({ data: { name, phone, isActive, createdBy: adminId } })).id,
      );
    supplierId = await makeSupplier(`${PREFIX} supplier`, `018${phoneSuffix}`, true);
    secondSupplierId = await makeSupplier(`${PREFIX} supplier 2`, `017${phoneSuffix}`, true);
    inactiveSupplierId = await makeSupplier(`${PREFIX} gone`, `016${phoneSuffix}`, false);
    const makeProduct = async (n: string, isActive: boolean) =>
      Number(
        (
          await prisma.product.create({
            data: {
              sku: `${PREFIX}-${n}`,
              name: `${PREFIX} product ${n}`,
              categoryId,
              purchasePrice: '10.00',
              sellingPrice: '20.00',
              isActive,
              createdBy: adminId,
            },
          })
        ).id,
      );
    productA = await makeProduct('A', true);
    productB = await makeProduct('B', true);
    productC = await makeProduct('C', true);
    inactiveProductId = await makeProduct('X', false);
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await prisma.purchaseOrder.deleteMany({ where: { id: { in: createdIds.map(BigInt) } } });
      await prisma.product.deleteMany({ where: { sku: { startsWith: PREFIX } } });
      await prisma.supplier.deleteMany({ where: { name: { startsWith: PREFIX } } });
      await prisma.category.deleteMany({ where: { name: { startsWith: PREFIX } } });
    } finally {
      await app.close();
    }
  });

  describe('access', () => {
    it('answers 401 without a token and 403 for Sales Staff on every route, changing nothing', async () => {
      const before = await mineCount();
      await request(app.getHttpServer()).post('/api/purchase-orders').send(body()).expect(401);
      await request(app.getHttpServer()).get('/api/purchase-orders/1').expect(401);
      await as('rafi').post('/api/purchase-orders').send(body()).expect(403);
      await as('rafi').get('/api/purchase-orders/1').expect(403);
      await as('rafi').patch('/api/purchase-orders/1').send({ expectedDate: null }).expect(403);
      await as('rafi').post('/api/purchase-orders/1/order').expect(403);
      await as('rafi').post('/api/purchase-orders/1/cancel').expect(403);
      expect(await mineCount()).toBe(before);
    });

    it('lets Administrator and Store Staff create', async () => {
      const res = await as('sadia').post('/api/purchase-orders').send(body()).expect(201);
      createdIds.push(res.body.id);
      await createPo();
    });
  });

  describe('create (FR-PO-01, FR-PO-02)', () => {
    it('creates a Draft with a PO number, lines and the total from the lines', async () => {
      const po = await createPo({ lines: [{ productId: productA, quantity: 50, unitCost: 700 }] });

      expect(po).toMatchObject({
        status: 'DRAFT',
        supplier: { id: supplierId, name: `${PREFIX} supplier` },
        orderDate: '2026-12-28',
        expectedDate: '2027-01-05',
        total: '35000.00',
        receivedAt: null,
        receivedBy: null,
        allowedNextStatuses: ['ORDERED', 'CANCELLED'],
      });
      expect(po.poNumber).toMatch(/^PO-\d{4}-\d{6}$/);
      expect(po.lines).toEqual([
        expect.objectContaining({
          productId: productA,
          sku: `${PREFIX}-A`,
          productName: `${PREFIX} product A`,
          quantity: 50,
          unitCost: '700.00',
          lineTotal: '35000.00',
        }),
      ]);
      const row = await rowOf(po.id);
      expect(row).toMatchObject({ status: 'DRAFT', total: '35000.00', lines: 1 });
    });

    it('adds up several lines and keeps pennies exact', async () => {
      const po = await createPo({
        lines: [
          { productId: productA, quantity: 3, unitCost: 0.1 },
          { productId: productB, quantity: 7, unitCost: 19.99 },
          { productId: productC, quantity: 1, unitCost: 0.01 },
        ],
      });
      expect(po.total).toBe('140.24');
      expect(po.lines.map((l: { lineTotal: string }) => l.lineTotal)).toEqual([
        '0.30',
        '139.93',
        '0.01',
      ]);
    });

    it('gives each new PO its own number, also when created at the same moment', async () => {
      const made = await Promise.all(Array.from({ length: 8 }, () => createPo()));
      const numbers = made.map((po) => po.poNumber as string);
      expect(new Set(numbers).size).toBe(8);
      const sequence = numbers.map((n) => Number(n.slice(-6))).sort((a, b) => a - b);
      expect(sequence[0]).toBeGreaterThan(2);
    });

    it('skips PO numbers that are already taken, as on a new database where the seed ran after the migration', async () => {
      const [{ next }] = await prisma.$queryRaw<{ next: string }[]>`
        SELECT (CASE WHEN is_called THEN last_value + 1 ELSE last_value END)::text AS next
        FROM purchase_order_number_seq`;
      const year = new Date().getFullYear();
      const taken = [0, 1, 2].map(
        (step) => `PO-${year}-${String(Number(next) + step).padStart(6, '0')}`,
      );
      for (const poNumber of taken) {
        const row = await prisma.purchaseOrder.create({
          data: {
            poNumber,
            supplierId: BigInt(supplierId),
            orderDate: new Date('2026-12-28'),
            createdBy: adminId,
          },
        });
        createdIds.push(Number(row.id));
      }
      const po = await createPo();
      expect(taken).not.toContain(po.poNumber);
      expect(po.poNumber).toMatch(/^PO-\d{4}-\d{6}$/);
    });

    it('records who created it and ignores status, total and poNumber sent by the client', async () => {
      const res = await as('mitu')
        .post('/api/purchase-orders')
        .send(body({ status: 'RECEIVED', total: '1.00', poNumber: 'HACKED', id: 1, createdBy: 1 }))
        .expect(201);
      createdIds.push(res.body.id);
      expect(res.body.status).toBe('DRAFT');
      expect(res.body.total).toBe('35025.00');
      expect(res.body.poNumber).not.toBe('HACKED');
      const mitu = await prisma.user.findFirstOrThrow({ where: { username: 'mitu' } });
      const row = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: BigInt(res.body.id) },
      });
      expect(row.createdBy).toBe(mitu.id);
    });

    it('allows no expected date', async () => {
      const po = await createPo({ expectedDate: undefined });
      expect(po.expectedDate).toBeNull();
    });

    // A row is a body, or a function of this file's own product A (so a bad quantity or cost is the only thing wrong)
    type Over = Record<string, unknown> | ((product: number) => Record<string, unknown>);
    const oneLine =
      (line: (product: number) => Record<string, unknown>): Over =>
      (product) => ({
        lines: [line(product)],
      });
    it.each<[string, Over]>([
      ['no lines key', { lines: undefined }],
      ['an empty lines list', { lines: [] }],
      ['lines that is not a list', { lines: 'x' }],
      ['quantity 0', oneLine((p) => ({ productId: p, quantity: 0, unitCost: 1 }))],
      ['a decimal quantity', oneLine((p) => ({ productId: p, quantity: 1.5, unitCost: 1 }))],
      ['a text quantity', oneLine((p) => ({ productId: p, quantity: '5', unitCost: 1 }))],
      [
        'a quantity above the database limit',
        oneLine((p) => ({ productId: p, quantity: 2147483648, unitCost: 1 })),
      ],
      ['a unit cost of 0', oneLine((p) => ({ productId: p, quantity: 1, unitCost: 0 }))],
      ['a negative unit cost', oneLine((p) => ({ productId: p, quantity: 1, unitCost: -0.01 }))],
      [
        'a unit cost with 3 decimals',
        oneLine((p) => ({ productId: p, quantity: 1, unitCost: 1.005 })),
      ],
      [
        'a unit cost above 9999999.99',
        oneLine((p) => ({ productId: p, quantity: 1, unitCost: 10000000 })),
      ],
      [
        'a unit cost too small to hold (0.0000001)',
        oneLine((p) => ({ productId: p, quantity: 1, unitCost: 0.0000001 })),
      ],
      ['a text unit cost', oneLine((p) => ({ productId: p, quantity: 1, unitCost: '10' }))],
      ['a missing productId', { lines: [{ quantity: 1, unitCost: 1 }] }],
      ['a productId of 0', { lines: [{ productId: 0, quantity: 1, unitCost: 1 }] }],
      [
        'a productId beyond the safe integer range',
        { lines: [{ productId: 9007199254740993, quantity: 1, unitCost: 1 }] },
      ],
      [
        'more than 200 lines',
        {
          lines: Array.from({ length: 201 }, (_, i) => ({
            productId: i + 1,
            quantity: 1,
            unitCost: 1,
          })),
        },
      ],
      ['no supplier', { supplierId: undefined }],
      ['a supplierId of 0', { supplierId: 0 }],
      ['a text supplierId', { supplierId: 'abc' }],
      ['a supplierId beyond the safe integer range', { supplierId: 9007199254740993 }],
      ['no order date', { orderDate: undefined }],
      ['an order date with the wrong shape', { orderDate: '28/12/2026' }],
      ['an order date that does not exist', { orderDate: '2026-02-30' }],
      ['an order date with a time', { orderDate: '2026-12-28T10:00:00Z' }],
      ['an expected date that does not exist', { expectedDate: '2026-13-01' }],
      ['an expected date before the order date', { expectedDate: '2026-12-27' }],
    ])('answers 400 and creates nothing for %s', async (_name, over) => {
      const before = await mineCount();
      const res = await as('mitu')
        .post('/api/purchase-orders')
        .send(body(typeof over === 'function' ? over(productA) : over))
        .expect(400);
      expect(res.body.message).toBeTruthy();
      expect(await mineCount()).toBe(before);
    });

    it('refuses the same product twice on one PO with a clear message', async () => {
      const res = await as('mitu')
        .post('/api/purchase-orders')
        .send(
          body({
            lines: [
              { productId: productA, quantity: 1, unitCost: 1 },
              { productId: productA, quantity: 2, unitCost: 2 },
            ],
          }),
        )
        .expect(400);
      expect(res.body).toMatchObject({ code: 'DUPLICATE_PRODUCT' });
    });

    it('names the line and the field once in a bad line message (lines.<index>.<field> ...)', async () => {
      const res = await as('mitu')
        .post('/api/purchase-orders')
        .send(
          body({
            lines: [
              { productId: productA, quantity: 0, unitCost: 1 },
              { productId: productB, quantity: 1, unitCost: -1 },
            ],
          }),
        )
        .expect(400);
      expect(res.body.message).toEqual([
        'lines.0.quantity must be at least 1',
        'lines.1.unitCost must be greater than 0',
      ]);
    });

    it('refuses a line or an order total too big to store with a plain message, creating nothing', async () => {
      const before = await mineCount();
      const bigLine = await as('mitu')
        .post('/api/purchase-orders')
        .send(body({ lines: [{ productId: productA, quantity: 2000, unitCost: 9999999.99 }] }))
        .expect(400);
      expect(bigLine.body.message).toBe(
        'Line 1 total is too large. Lower the quantity or the unit cost',
      );
      const bigOrder = await as('mitu')
        .post('/api/purchase-orders')
        .send(
          body({
            lines: [
              { productId: productA, quantity: 600, unitCost: 9999999.99 },
              { productId: productB, quantity: 600, unitCost: 9999999.99 },
            ],
          }),
        )
        .expect(400);
      expect(bigOrder.body.message).toBe(
        'The order total is too large. Remove a line or lower a quantity or a unit cost',
      );
      expect(JSON.stringify([bigLine.body, bigOrder.body]).toLowerCase()).not.toContain('database');
      expect(await mineCount()).toBe(before);
    });

    it('refuses an unknown or inactive supplier and an unknown or inactive product', async () => {
      const before = await mineCount();
      let res = await as('mitu')
        .post('/api/purchase-orders')
        .send(body({ supplierId: 999999999 }))
        .expect(400);
      expect(res.body).toMatchObject({ code: 'SUPPLIER_NOT_FOUND' });

      res = await as('mitu')
        .post('/api/purchase-orders')
        .send(body({ supplierId: inactiveSupplierId }))
        .expect(422);
      expect(res.body).toMatchObject({ code: 'SUPPLIER_INACTIVE' });

      res = await as('mitu')
        .post('/api/purchase-orders')
        .send(body({ lines: [{ productId: 999999999, quantity: 1, unitCost: 1 }] }))
        .expect(400);
      expect(res.body).toMatchObject({ code: 'PRODUCT_NOT_FOUND' });

      res = await as('mitu')
        .post('/api/purchase-orders')
        .send(body({ lines: [{ productId: inactiveProductId, quantity: 1, unitCost: 1 }] }))
        .expect(422);
      expect(res.body).toMatchObject({ code: 'PRODUCT_INACTIVE' });
      expect(await mineCount()).toBe(before);
    });

    it('rolls back the header when a line is refused (no half-saved PO)', async () => {
      const before = await mineCount();
      await as('mitu')
        .post('/api/purchase-orders')
        .send(
          body({
            lines: [
              { productId: productA, quantity: 1, unitCost: 1 },
              { productId: 999999999, quantity: 1, unitCost: 1 },
            ],
          }),
        )
        .expect(400);
      expect(await mineCount()).toBe(before);
    });
  });

  describe('view', () => {
    it('opens a PO by id with supplier, lines and total', async () => {
      const po = await createPo();
      const res = await as('sadia').get(`/api/purchase-orders/${po.id}`).expect(200);
      expect(res.body).toEqual(po);
    });

    it('answers 404 for an unknown id and 400 for a bad id', async () => {
      await as('mitu').get('/api/purchase-orders/999999999').expect(404);
      for (const id of ['abc', '0', '-1', '1.5', '9223372036854775808']) {
        await as('mitu').get(`/api/purchase-orders/${id}`).expect(400);
      }
    });
  });

  describe('edit (FR-PO-03)', () => {
    it('changes the header and replaces the lines, and the total follows', async () => {
      const po = await createPo();
      const res = await as('mitu')
        .patch(`/api/purchase-orders/${po.id}`)
        .send({
          supplierId: secondSupplierId,
          orderDate: '2026-12-29',
          expectedDate: null,
          lines: [
            { productId: productB, quantity: 4, unitCost: 25 },
            { productId: productC, quantity: 10, unitCost: 3.5 },
          ],
        })
        .expect(200);

      expect(res.body).toMatchObject({
        id: po.id,
        poNumber: po.poNumber,
        status: 'DRAFT',
        supplier: { id: secondSupplierId },
        orderDate: '2026-12-29',
        expectedDate: null,
        total: '135.00',
      });
      expect(res.body.lines.map((l: { productId: number }) => l.productId).sort()).toEqual(
        [productB, productC].sort(),
      );
      expect(await rowOf(po.id)).toMatchObject({ total: '135.00', lines: 2 });
    });

    it('changes one header field and leaves the lines alone', async () => {
      const po = await createPo();
      const res = await as('mitu')
        .patch(`/api/purchase-orders/${po.id}`)
        .send({ expectedDate: '2027-02-01' })
        .expect(200);
      expect(res.body.expectedDate).toBe('2027-02-01');
      expect(res.body.total).toBe(po.total);
      expect(res.body.lines).toHaveLength(2);
    });

    it('keeps the same product line with a new quantity (same product can stay on the PO)', async () => {
      const po = await createPo();
      const res = await as('mitu')
        .patch(`/api/purchase-orders/${po.id}`)
        .send({ lines: [{ productId: productA, quantity: 1, unitCost: 1 }] })
        .expect(200);
      expect(res.body.total).toBe('1.00');
    });

    it('answers 400 for an empty body, no lines, bad values and unknown references, changing nothing', async () => {
      const po = await createPo();
      const url = `/api/purchase-orders/${po.id}`;
      await as('mitu').patch(url).send({}).expect(400);
      await as('mitu').patch(url).send({ lines: [] }).expect(400);
      await as('mitu').patch(url).send({ orderDate: '2026-02-30' }).expect(400);
      await as('mitu')
        .patch(url)
        .send({ lines: [{ productId: productA, quantity: 1, unitCost: 0.0000001 }] })
        .expect(400);
      await as('mitu')
        .patch(url)
        .send({ lines: [{ productId: productA, quantity: 1, unitCost: 0 }] })
        .expect(400);
      await as('mitu').patch(url).send({ expectedDate: '2026-12-01' }).expect(400);
      await as('mitu')
        .patch(url)
        .send({ lines: [{ productId: productA, quantity: 0, unitCost: 1 }] })
        .expect(400);
      await as('mitu').patch(url).send({ supplierId: 999999999 }).expect(400);
      const refused = await as('mitu')
        .patch(url)
        .send({ lines: [{ productId: inactiveProductId, quantity: 1, unitCost: 1 }] })
        .expect(422);
      expect(refused.body.code).toBe('PRODUCT_INACTIVE');
      const inactive = await as('mitu')
        .patch(url)
        .send({ supplierId: inactiveSupplierId })
        .expect(422);
      expect(inactive.body.code).toBe('SUPPLIER_INACTIVE');
      expect((await as('mitu').get(url).expect(200)).body).toEqual(po);
    });

    it('ignores status, total and poNumber in the body', async () => {
      const po = await createPo();
      const res = await as('mitu')
        .patch(`/api/purchase-orders/${po.id}`)
        .send({ expectedDate: '2027-03-01', status: 'RECEIVED', total: '1.00', poNumber: 'X' })
        .expect(200);
      expect(res.body).toMatchObject({ status: 'DRAFT', total: po.total, poNumber: po.poNumber });
    });

    it('answers 404 for an unknown PO and 400 for a bad id', async () => {
      await as('mitu')
        .patch('/api/purchase-orders/999999999')
        .send({ expectedDate: null })
        .expect(404);
      await as('mitu').patch('/api/purchase-orders/abc').send({ expectedDate: null }).expect(400);
    });

    it('allows a supplier or product that went inactive after the PO was drafted to stay on it', async () => {
      const supplier = await prisma.supplier.create({
        data: { name: `${PREFIX} later`, phone: `015${phoneSuffix}`, createdBy: adminId },
      });
      const product = await prisma.product.create({
        data: {
          sku: `${PREFIX}-L`,
          name: `${PREFIX} later`,
          categoryId,
          purchasePrice: '1.00',
          sellingPrice: '2.00',
          createdBy: adminId,
        },
      });
      const po = await createPo({
        supplierId: Number(supplier.id),
        lines: [{ productId: Number(product.id), quantity: 1, unitCost: 5 }],
      });
      await prisma.supplier.update({ where: { id: supplier.id }, data: { isActive: false } });
      await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });

      const res = await as('mitu')
        .patch(`/api/purchase-orders/${po.id}`)
        .send({
          expectedDate: '2027-04-01',
          lines: [{ productId: Number(product.id), quantity: 9, unitCost: 5 }],
        })
        .expect(200);
      expect(res.body.total).toBe('45.00');
    });
  });

  describe('edit: references on a draft (IMS-19 review)', () => {
    it('keeps the same supplier when it went inactive and the form sends supplierId again', async () => {
      const supplier = await prisma.supplier.create({
        data: { name: `${PREFIX} same`, phone: `014${phoneSuffix}`, createdBy: adminId },
      });
      const po = await createPo({ supplierId: Number(supplier.id) });
      await prisma.supplier.update({ where: { id: supplier.id }, data: { isActive: false } });

      const res = await as('mitu')
        .patch(`/api/purchase-orders/${po.id}`)
        .send({ supplierId: Number(supplier.id), expectedDate: '2027-05-01' })
        .expect(200);
      expect(res.body.supplier.id).toBe(Number(supplier.id));
      expect(res.body.expectedDate).toBe('2027-05-01');

      const other = await as('mitu')
        .patch(`/api/purchase-orders/${po.id}`)
        .send({ supplierId: inactiveSupplierId })
        .expect(422);
      expect(other.body.code).toBe('SUPPLIER_INACTIVE');
    });

    it('refuses the same product twice and an unknown product on edit, changing nothing', async () => {
      const po = await createPo();
      const url = `/api/purchase-orders/${po.id}`;
      const twice = await as('mitu')
        .patch(url)
        .send({
          lines: [
            { productId: productA, quantity: 1, unitCost: 1 },
            { productId: productA, quantity: 2, unitCost: 2 },
          ],
        })
        .expect(400);
      expect(twice.body.code).toBe('DUPLICATE_PRODUCT');
      const unknown = await as('mitu')
        .patch(url)
        .send({ lines: [{ productId: 999999999, quantity: 1, unitCost: 1 }] })
        .expect(400);
      expect(unknown.body.code).toBe('PRODUCT_NOT_FOUND');
      expect((await as('mitu').get(url).expect(200)).body).toEqual(po);
    });

    it('refuses a total too big to store on edit with the same plain message, changing nothing', async () => {
      const po = await createPo();
      const url = `/api/purchase-orders/${po.id}`;
      const res = await as('mitu')
        .patch(url)
        .send({ lines: [{ productId: productA, quantity: 2000, unitCost: 9999999.99 }] })
        .expect(400);
      expect(res.body.message).toBe(
        'Line 1 total is too large. Lower the quantity or the unit cost',
      );
      expect((await as('mitu').get(url).expect(200)).body).toEqual(po);
    });
  });

  describe('order and cancel (FR-PO-03, FR-PO-04)', () => {
    it('moves Draft to Ordered, then makes the PO read-only', async () => {
      const po = await createPo();
      const ordered = await as('mitu').post(`/api/purchase-orders/${po.id}/order`).expect(200);
      expect(ordered.body).toMatchObject({
        id: po.id,
        status: 'ORDERED',
        total: po.total,
        allowedNextStatuses: ['RECEIVED', 'CANCELLED'],
      });

      const edit = await as('mitu')
        .patch(`/api/purchase-orders/${po.id}`)
        .send({ expectedDate: '2027-05-01' })
        .expect(409);
      expect(edit.body).toMatchObject({ code: 'PURCHASE_ORDER_NOT_EDITABLE' });
      expect(edit.body.message).toMatch(/Draft/);
      const lines = await as('mitu')
        .patch(`/api/purchase-orders/${po.id}`)
        .send({ lines: [{ productId: productA, quantity: 1, unitCost: 1 }] })
        .expect(409);
      expect(lines.body.code).toBe('PURCHASE_ORDER_NOT_EDITABLE');
      expect((await as('mitu').get(`/api/purchase-orders/${po.id}`).expect(200)).body).toEqual(
        ordered.body,
      );
    });

    it('cancels a Draft and an Ordered PO, and a Cancelled PO is read-only', async () => {
      const draft = await createPo();
      const cancelledDraft = await as('mitu')
        .post(`/api/purchase-orders/${draft.id}/cancel`)
        .expect(200);
      expect(cancelledDraft.body).toMatchObject({ status: 'CANCELLED', allowedNextStatuses: [] });

      const second = await createPo();
      await as('mitu').post(`/api/purchase-orders/${second.id}/order`).expect(200);
      const cancelledOrdered = await as('sadia')
        .post(`/api/purchase-orders/${second.id}/cancel`)
        .expect(200);
      expect(cancelledOrdered.body.status).toBe('CANCELLED');

      const edit = await as('mitu')
        .patch(`/api/purchase-orders/${draft.id}`)
        .send({ expectedDate: '2027-05-01' })
        .expect(409);
      expect(edit.body.code).toBe('PURCHASE_ORDER_NOT_EDITABLE');
    });

    it.each([
      ['ordering an Ordered PO', 'ORDERED', 'order', 'ORDERED'],
      ['ordering a Cancelled PO', 'CANCELLED', 'order', 'ORDERED'],
      ['cancelling a Cancelled PO', 'CANCELLED', 'cancel', 'CANCELLED'],
      ['ordering a Received PO', 'RECEIVED', 'order', 'ORDERED'],
      ['cancelling a Received PO', 'RECEIVED', 'cancel', 'CANCELLED'],
    ])(
      'answers 409 INVALID_TRANSITION for %s and changes nothing',
      async (_n, from, action, to) => {
        const po = await createPo();
        const id = BigInt(po.id);
        if (from !== 'DRAFT') {
          await prisma.$executeRaw`UPDATE purchase_orders SET status = 'ORDERED' WHERE id = ${id}`;
        }
        if (from === 'CANCELLED') {
          await prisma.$executeRaw`UPDATE purchase_orders SET status = 'CANCELLED' WHERE id = ${id}`;
        }
        if (from === 'RECEIVED') {
          await prisma.$executeRaw`UPDATE purchase_orders SET status = 'RECEIVED', received_at = now(), received_by = ${adminId} WHERE id = ${id}`;
        }
        const res = await as('mitu').post(`/api/purchase-orders/${po.id}/${action}`).expect(409);
        expect(res.body).toMatchObject({ code: 'INVALID_TRANSITION', from, to });
        expect((await rowOf(po.id)).status).toBe(from);
      },
    );

    it('answers 404 for an unknown PO and 400 for a bad id on order and cancel', async () => {
      await as('mitu').post('/api/purchase-orders/999999999/order').expect(404);
      await as('mitu').post('/api/purchase-orders/999999999/cancel').expect(404);
      await as('mitu').post('/api/purchase-orders/abc/order').expect(400);
      await as('mitu').post('/api/purchase-orders/0/cancel').expect(400);
    });

    it('refuses to order a PO that has no lines', async () => {
      const po = await createPo();
      await prisma.purchaseOrderLine.deleteMany({ where: { poId: BigInt(po.id) } });
      const res = await as('mitu').post(`/api/purchase-orders/${po.id}/order`).expect(422);
      expect(res.body.code).toBe('PURCHASE_ORDER_HAS_NO_LINES');
      expect((await rowOf(po.id)).status).toBe('DRAFT');
    });
  });

  // BA answer on 28 Dec 2026: Order must refuse a Draft whose supplier or product went inactive after it was saved
  describe('order: supplier and products must still be active (IMS-19, BA 28 Dec)', () => {
    // Own supplier and product per test (phone prefixes 013, 012, 011 are free), so the shared fixtures stay active
    const phonePrefixes = ['013', '012', '011'];
    let suppliersMade = 0;
    const freshSupplier = async () => {
      const phone = `${phonePrefixes[suppliersMade]}${phoneSuffix}`;
      suppliersMade += 1;
      const made = await prisma.supplier.create({
        data: { name: `${PREFIX} order-check ${suppliersMade}`, phone, createdBy: adminId },
      });
      return Number(made.id);
    };
    const freshProduct = async (n: string) => {
      const made = await prisma.product.create({
        data: {
          sku: `${PREFIX}-${n}`,
          name: `${PREFIX} product ${n}`,
          categoryId,
          purchasePrice: '10.00',
          sellingPrice: '20.00',
          createdBy: adminId,
        },
      });
      return { id: Number(made.id), sku: made.sku };
    };
    const deactivateSupplier = (id: number) =>
      prisma.supplier.update({ where: { id: BigInt(id) }, data: { isActive: false } });
    const deactivateProduct = (id: number) =>
      prisma.product.update({ where: { id: BigInt(id) }, data: { isActive: false } });

    it('refuses to order a Draft whose supplier was deactivated later, then orders it after the supplier is changed', async () => {
      const mine = await freshSupplier();
      const po = await createPo({ supplierId: mine });
      await deactivateSupplier(mine);

      const refused = await as('mitu').post(`/api/purchase-orders/${po.id}/order`).expect(422);
      expect(refused.body.code).toBe('SUPPLIER_INACTIVE');
      expect(refused.body.message).toBe(
        'The supplier is inactive. Choose an active supplier before ordering',
      );
      expect((await rowOf(po.id)).status).toBe('DRAFT');

      await as('mitu').patch(`/api/purchase-orders/${po.id}`).send({ supplierId }).expect(200);
      const ordered = await as('mitu').post(`/api/purchase-orders/${po.id}/order`).expect(200);
      expect(ordered.body.status).toBe('ORDERED');
    });

    it('refuses to order a Draft that has a product deactivated later, naming its SKU, then orders it after the line is removed', async () => {
      const gone = await freshProduct('D');
      const po = await createPo({
        lines: [
          { productId: productA, quantity: 1, unitCost: 5 },
          { productId: gone.id, quantity: 2, unitCost: 5 },
        ],
      });
      await deactivateProduct(gone.id);

      const refused = await as('mitu').post(`/api/purchase-orders/${po.id}/order`).expect(422);
      expect(refused.body.code).toBe('PRODUCT_INACTIVE');
      expect(refused.body.message).toBe(
        `Product ${gone.sku} is inactive. Remove it from the purchase order before ordering`,
      );
      expect((await rowOf(po.id)).status).toBe('DRAFT');

      await as('mitu')
        .patch(`/api/purchase-orders/${po.id}`)
        .send({ lines: [{ productId: productA, quantity: 1, unitCost: 5 }] })
        .expect(200);
      await as('mitu').post(`/api/purchase-orders/${po.id}/order`).expect(200);
    });

    it('still cancels such a Draft, and a Cancelled PO is refused as a wrong status move (409), not as inactive (422)', async () => {
      const mine = await freshSupplier();
      const po = await createPo({ supplierId: mine });
      await deactivateSupplier(mine);

      const cancelled = await as('mitu').post(`/api/purchase-orders/${po.id}/cancel`).expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');
      const again = await as('mitu').post(`/api/purchase-orders/${po.id}/order`).expect(409);
      expect(again.body.code).toBe('INVALID_TRANSITION');
    });

    it('leaves an Ordered PO alone when its supplier is deactivated later', async () => {
      const mine = await freshSupplier();
      const po = await createPo({ supplierId: mine });
      await as('mitu').post(`/api/purchase-orders/${po.id}/order`).expect(200);
      await deactivateSupplier(mine);

      const res = await as('mitu').get(`/api/purchase-orders/${po.id}`).expect(200);
      expect(res.body.status).toBe('ORDERED');
    });
  });

  describe('two requests at the same moment', () => {
    it('keeps the total equal to the lines when two edits race', async () => {
      const po = await createPo();
      const first = [{ productId: productA, quantity: 2, unitCost: 10 }];
      const second = [
        { productId: productB, quantity: 3, unitCost: 10 },
        { productId: productC, quantity: 4, unitCost: 10 },
      ];
      const [a, b] = await Promise.all([
        as('mitu').patch(`/api/purchase-orders/${po.id}`).send({ lines: first }),
        as('sadia').patch(`/api/purchase-orders/${po.id}`).send({ lines: second }),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const row = await rowOf(po.id);
      expect(['20.00', '70.00']).toContain(row.total);
      expect(row.lines).toBe(row.total === '20.00' ? 1 : 2);
    }, 30000);

    it('never half-edits when an edit races with Order: either the edit lands then Order, or the edit is refused', async () => {
      for (let round = 0; round < 5; round += 1) {
        const po = await createPo();
        const [edit, order] = await Promise.all([
          as('mitu')
            .patch(`/api/purchase-orders/${po.id}`)
            .send({ lines: [{ productId: productA, quantity: 9, unitCost: 10 }] }),
          as('sadia').post(`/api/purchase-orders/${po.id}/order`),
        ]);
        expect(order.status).toBe(200);
        expect([200, 409]).toContain(edit.status);
        if (edit.status === 409) expect(edit.body.code).toBe('PURCHASE_ORDER_NOT_EDITABLE');
        const row = await rowOf(po.id);
        expect(row.status).toBe('ORDERED');
        expect(row.total).toBe(edit.status === 200 ? '90.00' : po.total);
      }
    }, 60000);

    it('lets only one of two Order requests win and answers the other 409', async () => {
      const po = await createPo();
      const [a, b] = await Promise.all([
        as('mitu').post(`/api/purchase-orders/${po.id}/order`),
        as('sadia').post(`/api/purchase-orders/${po.id}/order`),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const loser = a.status === 409 ? a : b;
      expect(loser.body.code).toBe('INVALID_TRANSITION');
    }, 30000);
  });

  // BA validation 29 Dec (review of PR #97): the id routes must read the raw text, so 1.0, 1e0 and 1e1 are refused
  // (the global pipe would turn them into 1, 1 and 10 before ParseIdPipe runs)
  describe('bad id numbers are refused on every id route (IMS-19, BA validation 29 Dec)', () => {
    // Read only, so the plain spellings are safe to send
    it.each(['1.0', '1e0', '1e1', '1.5', '+1', '0', 'abc'])(
      'GET refuses the id %s with 400',
      async (id) => {
        await as('mitu').get(`/api/purchase-orders/${id}`).expect(400);
      },
    );

    // Spelled from the id of an own Draft: if a bad spelling were accepted it would act on this Draft only
    it('refuses another spelling of a real id on GET, PATCH, order and cancel, and changes nothing', async () => {
      const po = await createPo();
      for (const spelling of [`${po.id}.0`, `${po.id}e0`, `+${po.id}`]) {
        const url = `/api/purchase-orders/${spelling}`;
        await as('mitu').get(url).expect(400);
        await as('mitu').patch(url).send({ expectedDate: null }).expect(400);
        await as('mitu').post(`${url}/order`).expect(400);
        await as('mitu').post(`${url}/cancel`).expect(400);
      }
      const after = await as('mitu').get(`/api/purchase-orders/${po.id}`).expect(200);
      expect(after.body).toEqual(po);
    });
  });
});
