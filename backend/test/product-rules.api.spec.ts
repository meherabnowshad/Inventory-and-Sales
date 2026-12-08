import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

// IMS-13: SKU uniqueness, price rules and deactivation, tested through the real API and test database
describe('IMS-13 product rules (FR-PRD-02, FR-PRD-03, FR-PRD-05)', () => {
  let app: INestApplication; // the backend started inside the test
  let prisma: PrismaService; // direct database access, to check what was really saved
  let adminToken: string; // login of sadia (Administrator)
  let salesToken: string; // login of rafi (Sales Staff)
  let categoryId: number; // every test product goes into this test category
  const createdIds: number[] = []; // products to remove at the end
  const run = Date.now(); // makes names unique for each run
  let counter = 0;
  const nextSku = () => `T13-${run}-${++counter}`;

  const http = () => request(app.getHttpServer());
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${adminToken}`);

  // a correct product body; a test changes only the field it is checking
  const body = (changes: Record<string, unknown> = {}) => ({
    sku: nextSku(),
    name: 'IMS13 product',
    categoryId,
    purchasePrice: 700,
    sellingPrice: 950,
    minStock: 5,
    ...changes,
  });

  const create = async (changes: Record<string, unknown> = {}) => {
    const res = await auth(http().post('/api/products')).send(body(changes));
    if (res.status === 201) createdIds.push(res.body.id);
    return res;
  };

  const patch = (id: number | bigint | string, changes: object) =>
    auth(http().patch(`/api/products/${id}`)).send(changes);

  const stored = (id: number) => prisma.product.findUniqueOrThrow({ where: { id: BigInt(id) } });

  const login = async (username: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ usernameOrEmail: username, password: 'Smart@1234' });
    return (res.body.accessToken || res.body.token) as string;
  };

  // runs once before all tests: start the app, log in, make the category
  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);

    adminToken = await login('sadia');
    salesToken = await login('rafi');

    const category = await auth(http().post('/api/categories')).send({ name: `T13 ${run}` });
    categoryId = category.body.id;
  }, 30000);

  // runs once after all tests: remove the test data
  afterAll(async () => {
    if (!app) return;
    await prisma.product.deleteMany({ where: { id: { in: createdIds.map((id) => BigInt(id)) } } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await app.close();
  });

  describe('SKU uniqueness', () => {
    it('TC-PRD-001: the same SKU twice is refused with 409 SKU_TAKEN', async () => {
      const sku = nextSku();
      expect((await create({ sku })).status).toBe(201);
      const res = await create({ sku });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SKU_TAKEN');
    });

    it('TC-PRD-002: the same SKU in lower case is refused', async () => {
      const sku = nextSku();
      await create({ sku });
      const res = await create({ sku: sku.toLowerCase() });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SKU_TAKEN');
    });

    it('TC-PRD-003: spaces at the ends do not make a SKU new', async () => {
      const sku = nextSku();
      await create({ sku });
      const res = await create({ sku: `  ${sku}  ` });
      expect(res.status).toBe(409);
    });

    it('TC-PRD-004: an edit cannot take the SKU of another product', async () => {
      const first = await create();
      const second = await create();
      const res = await patch(second.body.id, { sku: first.body.sku });
      expect(res.status).toBe(409);
      expect((await stored(second.body.id)).sku).toBe(second.body.sku);
    });

    it('TC-PRD-005: the SKU of a deactivated product is still taken', async () => {
      const first = await create();
      await patch(first.body.id, { isActive: false });
      const res = await create({ sku: first.body.sku });
      expect(res.status).toBe(409);
    });

    it('TC-PRD-006: two creates at the same moment give one 201 and one 409', async () => {
      const sku = nextSku();
      const results = await Promise.all([create({ sku }), create({ sku })]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it('TC-PRD-007: a SKU of 40 characters is accepted', async () => {
      const sku = nextSku().padEnd(40, 'X');
      expect((await create({ sku })).status).toBe(201);
    });

    it('TC-PRD-008: a SKU of 41 characters or only spaces gives 400', async () => {
      expect((await create({ sku: 'X'.repeat(41) })).status).toBe(400);
      expect((await create({ sku: '   ' })).status).toBe(400);
    });

    it('TC-PRD-009: the SKU is locked once the product has a stock movement (422)', async () => {
      // a seeded product that already received stock
      const movement = await prisma.stockMovement.findFirstOrThrow({ include: { product: true } });
      const res = await patch(movement.product.id, { sku: `${movement.product.sku}-X` });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('SKU_LOCKED');
    });
  });

  describe('Price rules', () => {
    it.each([
      ['TC-PRD-010: a negative price', -1],
      ['TC-PRD-011: a price with 3 decimals', 950.555],
      ['TC-PRD-012: a price sent as text', '950'],
      ['TC-PRD-013: a null price', null],
      ['TC-PRD-014: a price above the maximum', 10000000],
    ])('%s gives 400 naming the field', async (_title, price) => {
      for (const field of ['purchasePrice', 'sellingPrice']) {
        const res = await create({ [field]: price });
        expect(res.status).toBe(400);
        expect(JSON.stringify(res.body.message)).toContain(field);
      }
    });

    it('TC-PRD-015: the lowest and highest prices are accepted', async () => {
      const res = await create({ purchasePrice: 0, sellingPrice: 9999999.99 });
      expect(res.status).toBe(201);
      expect(res.body.purchasePrice).toBe('0.00');
      expect(res.body.sellingPrice).toBe('9999999.99');
    });

    it('TC-PRD-016: selling below purchase is saved with a warning', async () => {
      const res = await create({ purchasePrice: 700, sellingPrice: 600 });
      expect(res.status).toBe(201);
      expect(res.body.warnings[0].code).toBe('SELLING_BELOW_PURCHASE');
    });

    it('TC-PRD-017: selling equal to purchase has no warning', async () => {
      const res = await create({ purchasePrice: 700, sellingPrice: 700 });
      expect(res.body.warnings).toEqual([]);
    });

    it('TC-PRD-018: raising the selling price removes the warning', async () => {
      const created = await create({ purchasePrice: 700, sellingPrice: 600 });
      const res = await patch(created.body.id, { sellingPrice: 900 });
      expect(res.status).toBe(200);
      expect(res.body.warnings).toEqual([]);
    });

    it('TC-PRD-019: a refused price edit leaves the stored price unchanged', async () => {
      const created = await create();
      expect((await patch(created.body.id, { sellingPrice: -5 })).status).toBe(400);
      expect((await stored(created.body.id)).sellingPrice.toFixed(2)).toBe('950.00');
    });

    it('TC-PRD-020: a minimum stock of -1 or 2.5 gives 400', async () => {
      expect((await create({ minStock: -1 })).status).toBe(400);
      expect((await create({ minStock: 2.5 })).status).toBe(400);
    });
  });

  describe('Deactivation', () => {
    it('TC-PRD-021: a deactivated product is still readable', async () => {
      const created = await create();
      expect((await patch(created.body.id, { isActive: false })).status).toBe(200);
      const res = await auth(http().get(`/api/products/${created.body.id}`));
      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(false);
    });

    it('TC-PRD-022: a deactivated product can be reactivated', async () => {
      const created = await create();
      await patch(created.body.id, { isActive: false });
      const res = await patch(created.body.id, { isActive: true });
      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(true);
    });

    it('TC-PRD-023: isActive as text or null gives 400 and changes nothing', async () => {
      const created = await create();
      expect((await patch(created.body.id, { isActive: 'false' })).status).toBe(400);
      expect((await patch(created.body.id, { isActive: null })).status).toBe(400);
      expect((await stored(created.body.id)).isActive).toBe(true);
    });

    it('TC-PRD-024: there is no DELETE for products', async () => {
      const created = await create();
      const res = await auth(http().delete(`/api/products/${created.body.id}`));
      expect(res.status).toBe(404);
      expect((await stored(created.body.id)).id).toBeTruthy();
    });

    // todo, not forgotten: no API creates a sale or a purchase order yet, so there is nothing to call
    // BA decision (8 Dec 2026): moved to the test tasks of the first sales invoice and purchase order stories
    // test it there: deactivate a product (as in TC-PRD-021), then expect the sale and the order to be refused
    it.todo('TC-PRD-025: a deactivated product cannot be bought or sold (no sales/order API yet)');
  });

  describe('Security', () => {
    it('TC-PRD-026: no token gives 401 on create and edit', async () => {
      const created = await create();
      expect((await http().post('/api/products').send(body())).status).toBe(401);
      const res = await http().patch(`/api/products/${created.body.id}`).send({ isActive: false });
      expect(res.status).toBe(401);
      expect((await stored(created.body.id)).isActive).toBe(true);
    });

    it('TC-PRD-027: Sales Staff cannot deactivate a product (403)', async () => {
      const created = await create();
      const res = await http()
        .patch(`/api/products/${created.body.id}`)
        .set('Authorization', `Bearer ${salesToken}`)
        .send({ isActive: false });
      expect(res.status).toBe(403);
      expect((await stored(created.body.id)).isActive).toBe(true);
    });

    it('TC-PRD-028: protected fields sent by the client are ignored', async () => {
      const res = await create({ id: 1, stockQty: 999, isActive: false });
      expect(res.status).toBe(201);
      expect(res.body.id).not.toBe(1);
      expect(res.body.stockQty).toBe(0);
      expect(res.body.isActive).toBe(true);
    });

    it('TC-PRD-029: SQL and script text is stored as plain text', async () => {
      const name = "<script>alert(1)</script>'; DROP TABLE products;--";
      const res = await create({ name });
      expect(res.status).toBe(201);
      expect((await stored(res.body.id)).name).toBe(name);
    });

    it('TC-PRD-030: a huge id gives 400, never 500', async () => {
      const url = '/api/products/9223372036854775807';
      expect((await auth(http().get(url))).status).toBe(400);
      expect((await auth(http().patch(url)).send({ isActive: false })).status).toBe(400);
    });
  });

  describe('Extra positive, boundary, edge and security cases', () => {
    // positive: every field sent is really saved
    it('TC-PRD-031: a normal product is created with every field saved', async () => {
      const sku = nextSku();
      const res = await create({ sku, name: 'IMS13 full product' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        sku,
        name: 'IMS13 full product',
        categoryId,
        purchasePrice: '700.00',
        sellingPrice: '950.00',
        minStock: 5,
        stockQty: 0,
        isActive: true,
        warnings: [],
      });
    });

    // positive: the second role that may write products (mitu)
    it('TC-PRD-032: Store Staff can create and deactivate a product', async () => {
      const storeToken = await login('mitu');
      const created = await http()
        .post('/api/products')
        .set('Authorization', `Bearer ${storeToken}`)
        .send(body());
      expect(created.status).toBe(201);
      createdIds.push(created.body.id); // removed by afterAll

      const res = await http()
        .patch(`/api/products/${created.body.id}`)
        .set('Authorization', `Bearer ${storeToken}`)
        .send({ isActive: false });
      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(false);
    });

    // boundary: just below the lowest price
    it('TC-PRD-033: a price of -0.01 gives 400', async () => {
      expect((await create({ purchasePrice: -0.01 })).status).toBe(400);
      expect((await create({ sellingPrice: -0.01 })).status).toBe(400);
    });

    // boundary: lowest and highest minimum stock
    it('TC-PRD-034: a minimum stock of 0 and 2147483647 is accepted', async () => {
      expect((await create({ minStock: 0 })).status).toBe(201);
      expect((await create({ minStock: 2147483647 })).status).toBe(201);
    });

    // boundary: one above the database integer limit
    it('TC-PRD-035: a minimum stock of 2147483648 gives 400', async () => {
      expect((await create({ minStock: 2147483648 })).status).toBe(400);
    });

    // edge: the same action twice
    it('TC-PRD-036: deactivating an already inactive product keeps it inactive', async () => {
      const created = await create();
      await patch(created.body.id, { isActive: false });
      const res = await patch(created.body.id, { isActive: false });
      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(false);
    });

    // security: a token the server did not sign
    it('TC-PRD-037: a fake token gives 401 and changes nothing', async () => {
      const created = await create();
      const res = await http()
        .patch(`/api/products/${created.body.id}`)
        .set('Authorization', 'Bearer fake.token.value')
        .send({ isActive: false });
      expect(res.status).toBe(401);
      expect((await stored(created.body.id)).isActive).toBe(true);
    });
  });
});
