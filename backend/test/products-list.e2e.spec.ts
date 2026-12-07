import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

// API tests for GET /api/products, the searchable and paginated catalog (IMS-12 | FR-PRD-06),
// against the real test database. Only what needs the real database or HTTP stack is here: the real
// SQL for search, LIKE escaping, the stock_qty < min_stock column comparison, sorting, paging, roles.
// The query-string rules and the query built for Prisma are unit tests:
// src/products/dto/product.dto.spec.ts and src/products/products.service.spec.ts
//
// Every case filters on a category made for this run, so seed data and other test files never change
// the counts
describe('Products list API (IMS-12 | FR-PRD-06)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tokens: Record<'admin' | 'store' | 'sales', string> = { admin: '', store: '', sales: '' };
  let categoryId: number;
  let categoryName: string;
  const createdProductIds: number[] = [];
  const run = Date.now(); // keeps SKUs, names and the category unique between runs
  const tag = `L12x${run}`; // a word only this run's products contain

  const http = () => request(app.getHttpServer());
  const list = (query: Record<string, string | number | boolean> = {}, token = tokens.admin) =>
    http()
      .get('/api/products')
      .query({ categoryId, ...query })
      .set('Authorization', `Bearer ${token}`);

  // The five products of this run. stockQty and isActive are set straight in the database: no API
  // sets stock, and a stock movement would also lock the SKU and block clean-up
  const fixtures = [
    { key: 'A', name: `Alpha ${tag} Mouse`, stockQty: 5, minStock: 10, isActive: true }, // low
    { key: 'B', name: `Bravo ${tag} Keyboard`, stockQty: 10, minStock: 10, isActive: true }, // at threshold: not low
    { key: 'C', name: `Charlie ${tag} 50%_off`, stockQty: 50, minStock: 10, isActive: false },
    { key: 'D', name: `Delta ${tag} 500 off`, stockQty: 0, minStock: 0, isActive: true }, // no threshold: not low
    { key: 'E', name: `Echo ${tag}`, stockQty: 1, minStock: 3, isActive: true }, // low
  ];
  const skuOf = (key: string) => `L12-${run}-${key}`;
  const keysOf = (items: { sku: string }[]) => items.map((p) => p.sku.split('-').pop());

  const login = async (username: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ usernameOrEmail: username, password: 'Smart@1234' });
    expect(res.status, `login as ${username}`).toBe(200);
    return res.body.accessToken as string;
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

    // seed users, one per role
    tokens.admin = await login('sadia');
    tokens.store = await login('mitu');
    tokens.sales = await login('rafi');

    categoryName = `T12 ${run}`;
    const category = await http()
      .post('/api/categories')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({ name: categoryName });
    expect(category.status).toBe(201);
    categoryId = category.body.id;

    for (const f of fixtures) {
      const res = await http()
        .post('/api/products')
        .set('Authorization', `Bearer ${tokens.admin}`)
        .send({
          sku: skuOf(f.key),
          name: f.name,
          categoryId,
          purchasePrice: 100,
          sellingPrice: 150,
          minStock: f.minStock,
        });
      expect(res.status).toBe(201);
      createdProductIds.push(res.body.id);
      await prisma.product.update({
        where: { id: BigInt(res.body.id) },
        data: { stockQty: f.stockQty, isActive: f.isActive },
      });
    }
  });

  afterAll(async () => {
    if (app) {
      // the test products have no stock movements, so they can be removed; then their category
      await prisma.product.deleteMany({ where: { id: { in: createdProductIds.map(BigInt) } } });
      await prisma.category.deleteMany({ where: { id: categoryId } }).catch(() => {});
      await app.close();
    }
  });

  describe('roles (NFR-SEC-01): every role reads the catalog', () => {
    it.each(['admin', 'store', 'sales'] as const)('%s gets 200', async (role) => {
      const res = await list({}, tokens[role]);
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(5);
    });

    it('without a token the answer is 401 and no product is shown', async () => {
      const res = await http().get('/api/products');
      expect(res.status).toBe(401);
      expect(res.body).not.toHaveProperty('items');
    });

    it('with a forged token the answer is 401', async () => {
      const res = await list({}, `${tokens.admin.slice(0, -4)}AAAA`);
      expect(res.status).toBe(401);
    });
  });

  describe('response shape', () => {
    it('answers { items, page, size, total } with 20 per page by default', async () => {
      const res = await list();
      expect(res.body).toMatchObject({ page: 1, size: 20, total: 5 });
      expect(res.body.items).toHaveLength(5);
    });

    it('each item has the stock, threshold, low-stock marker and category name', async () => {
      const res = await list({ q: skuOf('A') });
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        id: createdProductIds[0],
        sku: skuOf('A'),
        name: `Alpha ${tag} Mouse`,
        categoryId,
        categoryName,
        purchasePrice: '100.00',
        sellingPrice: '150.00',
        stockQty: 5,
        minStock: 10,
        lowStock: true,
        isActive: true,
      });
    });

    it('never sends createdBy, the raw category object or other internal fields', async () => {
      const res = await list();
      for (const item of res.body.items) {
        expect(item).not.toHaveProperty('createdBy');
        expect(item).not.toHaveProperty('category');
      }
    });

    it('the low-stock marker is true only below the threshold, not at it (BR-10)', async () => {
      const res = await list();
      const low = Object.fromEntries(
        res.body.items.map((p: { sku: string; lowStock: boolean }) => [
          p.sku.split('-').pop(),
          p.lowStock,
        ]),
      );
      expect(low).toEqual({ A: true, B: false, C: false, D: false, E: true });
    });
  });

  describe('search by name or SKU (FR-PRD-06)', () => {
    it('finds by part of the name, case ignored', async () => {
      const res = await list({ q: 'alpha' });
      expect(keysOf(res.body.items)).toEqual(['A']);
    });

    it('finds by part of the SKU, case ignored', async () => {
      const res = await list({ q: skuOf('B').toLowerCase() });
      expect(keysOf(res.body.items)).toEqual(['B']);
    });

    it('finds every product sharing a word, and ignores spaces around the term', async () => {
      const res = await list({ q: `  ${tag.toLowerCase()}  ` });
      expect(res.body.total).toBe(5);
    });

    it('% and _ are plain characters: "50%" finds "50%_off", not "500 off"', async () => {
      expect(keysOf((await list({ q: '50%' })).body.items)).toEqual(['C']);
      expect(keysOf((await list({ q: '%_' })).body.items)).toEqual(['C']);
      expect((await list({ q: '%' })).body.total).toBe(1);
      expect((await list({ q: '_' })).body.total).toBe(1);
    });

    it('a search with no match is an empty list, not an error', async () => {
      const res = await list({ q: 'no-such-product-anywhere' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ items: [], total: 0 });
    });

    it.each(["' OR '1'='1", "'; DROP TABLE products; --", '\\', '\\%', '") OR 1=1 --'])(
      'SQL in the search is only text (NFR-SEC-02): %s',
      async (q) => {
        const res = await list({ q });
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(0);
      },
    );

    it('the products table is still there after the injection attempts', async () => {
      expect((await list()).body.total).toBe(5);
    });
  });

  describe('filters (FR-PRD-06)', () => {
    it('status=active hides inactive products, status=inactive shows only them', async () => {
      expect(keysOf((await list({ status: 'active' })).body.items)).toEqual(['A', 'B', 'D', 'E']);
      expect(keysOf((await list({ status: 'inactive' })).body.items)).toEqual(['C']);
    });

    it('status is all by default: inactive products stay listed (deactivated, never deleted)', async () => {
      expect(keysOf((await list()).body.items)).toContain('C');
    });

    it('lowStock=true compares each row with its own threshold: stock_qty < min_stock', async () => {
      expect(keysOf((await list({ lowStock: true })).body.items)).toEqual(['A', 'E']);
    });

    it('lowStock=false lists the rest', async () => {
      expect(keysOf((await list({ lowStock: false })).body.items)).toEqual(['B', 'C', 'D']);
    });

    it('a category with no products gives an empty list', async () => {
      const res = await list({ categoryId: 2147483647 });
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(0);
    });

    it('combines search, status and low stock with AND', async () => {
      const res = await list({ q: tag, status: 'active', lowStock: true, sort: 'stock' });
      expect(keysOf(res.body.items)).toEqual(['E', 'A']);
      expect(res.body.total).toBe(2);
    });
  });

  describe('sort (FR-PRD-06: by name, SKU or stock)', () => {
    it('by name A to Z by default', async () => {
      expect(keysOf((await list()).body.items)).toEqual(['A', 'B', 'C', 'D', 'E']);
    });

    it('by SKU, Z to A', async () => {
      expect(keysOf((await list({ sort: 'sku', order: 'desc' })).body.items)).toEqual([
        'E',
        'D',
        'C',
        'B',
        'A',
      ]);
    });

    it('by stock, lowest first and highest first', async () => {
      expect(keysOf((await list({ sort: 'stock' })).body.items)).toEqual(['D', 'E', 'A', 'B', 'C']);
      expect(keysOf((await list({ sort: 'stock', order: 'desc' })).body.items)).toEqual([
        'C',
        'B',
        'A',
        'E',
        'D',
      ]);
    });
  });

  describe('pagination (FR-PRD-06, engineering spec section 4)', () => {
    it('walks the pages: every product once, none twice, total the same on each page', async () => {
      const pages = await Promise.all([1, 2, 3].map((page) => list({ page, size: 2 })));
      expect(pages.map((r) => keysOf(r.body.items))).toEqual([['A', 'B'], ['C', 'D'], ['E']]);
      for (const r of pages) {
        expect(r.body).toMatchObject({ size: 2, total: 5 });
      }
    });

    it('a page past the end is an empty list with the real total', async () => {
      const res = await list({ page: 4, size: 2 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ items: [], page: 4, size: 2, total: 5 });
    });

    it('accepts the largest page size, 100', async () => {
      expect((await list({ size: 100 })).status).toBe(200);
    });
  });

  describe('bad query strings get 400, never 500 (NFR-SEC-04)', () => {
    it.each([
      ['page', '0'],
      ['page', '1e20'],
      ['size', '101'],
      ['categoryId', '99999999999'],
      ['status', 'deleted'],
      ['lowStock', 'yes'],
      ['sort', 'password_hash'],
      ['order', 'asc; DROP TABLE products'],
      ['q', 'x'.repeat(121)],
    ])('%s=%s', async (param, value) => {
      const res = await list({ [param]: value });
      expect(res.status).toBe(400);
      // no stack trace, SQL or Prisma detail in the error body
      expect(JSON.stringify(res.body)).not.toMatch(/stack|prisma|select |at \w+ \(/i);
    });

    it('a repeated parameter (?status=active&status=all) is a 400', async () => {
      const res = await http()
        .get(`/api/products?categoryId=${categoryId}&status=active&status=all`)
        .set('Authorization', `Bearer ${tokens.admin}`);
      expect(res.status).toBe(400);
    });

    it('unknown parameters are ignored, not used as filters', async () => {
      const res = await list({ isActive: false, createdBy: 1 });
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(5);
    });
  });

  it('GET /api/products/:id still answers next to the list route', async () => {
    const res = await http()
      .get(`/api/products/${createdProductIds[0]}`)
      .set('Authorization', `Bearer ${tokens.admin}`);
    expect(res.status).toBe(200);
    expect(res.body.sku).toBe(skuOf('A'));
  });
});
