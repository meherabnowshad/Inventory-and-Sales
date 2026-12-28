import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { UserRole } from '../src/auth/constants/roles';
import { MAX_PAGE, MAX_PAGE_SIZE } from '../src/suppliers/dto/list-suppliers-query.dto';
import {
  MAX_PAGE as MAX_USERS_PAGE,
  MAX_PAGE_SIZE as MAX_USERS_PAGE_SIZE,
} from '../src/users/dto/list-users-query.dto';

describe('API Integration Tests against Test Database (IMS-51.2 | NFR-OPS-01)', () => {
  let app: INestApplication;
  let createdCategoryId: number;
  let authToken: string;
  let refreshToken: string;
  let roleTokens: Record<UserRole, string>;
  const getRoleToken = (role: UserRole, token = roleTokens[role]): string => {
    if (
      typeof token !== 'string' ||
      token.trim().length === 0 ||
      token === 'undefined' ||
      token === 'null'
    ) {
      throw new Error(`No access token found for role "${role}"`);
    }
    return token;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );
    await app.init();

    // Authenticate with seeded user (sadia) to obtain Bearer token for protected routes (IMS-05.5)
    const loginRes = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ usernameOrEmail: 'sadia', password: 'Smart@1234' });
    authToken = loginRes.body.accessToken || loginRes.body.token;

    expect(loginRes.body).not.toHaveProperty('refreshToken');
    const refreshCookie = loginRes.headers['set-cookie']?.find((cookie) =>
      cookie.startsWith('refreshToken='),
    );
    expect(refreshCookie).toBeDefined();
    refreshToken = refreshCookie?.split(';', 1)[0].slice('refreshToken='.length) ?? '';

    roleTokens = {} as Record<UserRole, string>;
    for (const [role, username] of [
      [UserRole.Administrator, 'sadia'],
      [UserRole.SalesStaff, 'rafi'],
      [UserRole.StoreStaff, 'mitu'],
    ] as const) {
      const roleLogin = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ usernameOrEmail: username, password: 'Smart@1234' });
      roleTokens[role] = roleLogin.body.accessToken || roleLogin.body.token;
    }
  });

  afterAll(async () => {
    if (app) {
      if (createdCategoryId) {
        try {
          const prisma = app.get(PrismaService);
          await prisma.category.delete({ where: { id: createdCategoryId } }).catch(() => {});
        } catch {
          // ignore cleanup errors
        }
      }
      await app.close();
    }
  });

  describe('Health API (GET /api/health)', () => {
    it('returns status UP and reports database connected', async () => {
      const res = await request(app.getHttpServer()).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'UP',
        service: 'Inventory and Sales Backend API (NestJS 10)',
        version: '1.0.0',
        database: {
          connected: true,
        },
      });
    });
  });

  describe('Authentication Enforcement (IMS-05.5 | NFR-SEC-01)', () => {
    it('rejects unauthenticated requests to protected endpoints with HTTP 401', async () => {
      const res = await request(app.getHttpServer()).get('/api/categories');
      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Authorization header is missing');
    });

    it('rejects requests with invalid Bearer token with HTTP 401', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/categories')
        .set('Authorization', 'Bearer invalid_token_123');
      expect(res.status).toBe(401);
    });

    it('rejects requests using a refresh token as Bearer token on protected endpoints with HTTP 401 (TC-API-081 | NFR-SEC-01, NFR-SEC-05)', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/categories')
        .set('Authorization', `Bearer ${refreshToken}`);
      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Invalid or expired token');
    });
  });

  describe('Role Permission Matrix (IMS-07)', () => {
    const roles = [UserRole.Administrator, UserRole.SalesStaff, UserRole.StoreStaff];

    it.each(
      roles.flatMap((role) => [
        [role, 'health', 200],
        [role, 'auth/me', 200],
        [role, 'categories', 200],
        // SEC10-1: purchase prices and inactive products, not for Sales Staff
        [role, 'inventory', role === UserRole.SalesStaff ? 403 : 200],
        [role, 'sales', role === UserRole.StoreStaff ? 403 : 200],
      ]),
    )('%s can access /api/%s with status %i', async (role, endpoint, expectedStatus) => {
      const res = await request(app.getHttpServer())
        .get(`/api/${endpoint}`)
        .set('Authorization', `Bearer ${roleTokens[role as UserRole]}`);

      expect(res.status).toBe(expectedStatus);
      if (expectedStatus === 200 && endpoint === 'auth/me') {
        expect(res.body.mustResetPassword).toEqual(expect.any(Boolean));
        expect(res.body).not.toHaveProperty('passwordHash');
      }
      if (expectedStatus === 403) {
        expect(res.body).toEqual({
          statusCode: 403,
          code: 'FORBIDDEN_ROLE',
          message: 'You do not have permission to perform this action',
        });
      }
    });

    it.each([
      [UserRole.Administrator, 201],
      [UserRole.SalesStaff, 403],
      [UserRole.StoreStaff, 201],
    ])('role %s category POST status %i', async (role, expectedStatus) => {
      const res = await request(app.getHttpServer())
        .post('/api/categories')
        .set('Authorization', `Bearer ${roleTokens[role as UserRole]}`)
        .send({ name: `IMS07 Matrix ${role} ${Date.now()}` });

      expect(res.status).toBe(expectedStatus);
      if (expectedStatus === 403) {
        expect(res.body.code).toBe('FORBIDDEN_ROLE');
      } else if (res.body.id) {
        const prisma = app.get(PrismaService);
        await prisma.category.delete({ where: { id: res.body.id } });
      }
    });

    it('forbidden Sales Staff POST, PATCH, and DELETE do not change categories', async () => {
      const prisma = app.get(PrismaService);
      const category = await prisma.category.findFirstOrThrow();
      const before = await prisma.category.count();

      const postRes = await request(app.getHttpServer())
        .post('/api/categories')
        .set('Authorization', `Bearer ${roleTokens[UserRole.SalesStaff]}`)
        .send({ name: `Forbidden IMS07 ${Date.now()}` });
      expect(postRes.status).toBe(403);
      expect(postRes.body.code).toBe('FORBIDDEN_ROLE');
      expect(await prisma.category.count()).toBe(before);

      const patchRes = await request(app.getHttpServer())
        .patch(`/api/categories/${category.id}`)
        .set('Authorization', `Bearer ${roleTokens[UserRole.SalesStaff]}`)
        .send({ description: 'Forbidden role patch' });
      expect(patchRes.status).toBe(403);
      expect(patchRes.body.code).toBe('FORBIDDEN_ROLE');
      expect(
        (await prisma.category.findUniqueOrThrow({ where: { id: category.id } })).description,
      ).toBe(category.description);

      const deleteRes = await request(app.getHttpServer())
        .delete(`/api/categories/${category.id}`)
        .set('Authorization', `Bearer ${roleTokens[UserRole.SalesStaff]}`);
      expect(deleteRes.status).toBe(403);
      expect(deleteRes.body.code).toBe('FORBIDDEN_ROLE');
      expect(await prisma.category.findUnique({ where: { id: category.id } })).not.toBeNull();
    });
  });

  describe('Categories API (/api/categories)', () => {
    it('GET /api/categories returns seeded categories sorted by name', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/categories')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThanOrEqual(1);

      const names = res.body.map((c: { name: string }) => c.name);
      expect(names).toContain('Keyboards');
    });

    it('POST /api/categories creates a new category in the database', async () => {
      const newCategory = {
        name: `CI Test Category ${Date.now()}`,
        description: 'Created by automated CI API test suite',
      };

      const res = await request(app.getHttpServer())
        .post('/api/categories')
        .set('Authorization', `Bearer ${authToken}`)
        .send(newCategory);

      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty('id');
      expect(res.body.name).toBe(newCategory.name);
      expect(res.body.description).toBe(newCategory.description);
      expect(res.body.isActive).toBe(true);

      createdCategoryId = res.body.id;
    });

    it('GET /api/categories/:id returns the created category', async () => {
      expect(createdCategoryId).toBeDefined();

      const res = await request(app.getHttpServer())
        .get(`/api/categories/${createdCategoryId}`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(createdCategoryId);
    });

    it.each(['1.0', '1e0', '1e1', '1.5', '+1', '0', 'abc'])(
      '/api/categories/%s rejects a non-whole id for GET, PATCH, and DELETE',
      async (id) => {
        const token = getRoleToken(UserRole.Administrator);
        const get = await request(app.getHttpServer())
          .get(`/api/categories/${id}`)
          .set('Authorization', `Bearer ${token}`);
        expect(get.status).toBe(400);
        expect(get.body.message).toMatch(/id.*whole number/i);

        const patch = await request(app.getHttpServer())
          .patch(`/api/categories/${id}`)
          .set('Authorization', `Bearer ${token}`)
          .send({});
        expect(patch.status).toBe(400);
        expect(patch.body.message).toMatch(/id.*whole number/i);

        const remove = await request(app.getHttpServer())
          .delete(`/api/categories/${id}`)
          .set('Authorization', `Bearer ${token}`);
        expect(remove.status).toBe(400);
        expect(remove.body.message).toMatch(/id.*whole number/i);
      },
    );

    it('PATCH /api/categories/:id updates the category details', async () => {
      expect(createdCategoryId).toBeDefined();

      const res = await request(app.getHttpServer())
        .patch(`/api/categories/${createdCategoryId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ description: 'Updated by CI API test' });

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(createdCategoryId);
      expect(res.body.description).toBe('Updated by CI API test');
    });

    it('rejects null name and isActive without changing the category', async () => {
      const prisma = app.get(PrismaService);
      const before = await prisma.category.findUniqueOrThrow({
        where: { id: createdCategoryId },
        select: { name: true, isActive: true, description: true },
      });

      const nullIsActive = await request(app.getHttpServer())
        .patch(`/api/categories/${createdCategoryId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ isActive: null });
      expect(nullIsActive.status).toBe(400);
      expect(JSON.stringify(nullIsActive.body.message)).toContain('isActive');

      const nullName = await request(app.getHttpServer())
        .patch(`/api/categories/${createdCategoryId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: null });
      expect(nullName.status).toBe(400);
      expect(JSON.stringify(nullName.body.message)).toContain('name');

      const after = await prisma.category.findUniqueOrThrow({
        where: { id: createdCategoryId },
        select: { name: true, isActive: true, description: true },
      });
      expect(after).toEqual(before);
    });

    it('PATCH /api/categories/:id clears the description when sent as null', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/categories/${createdCategoryId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ description: null });

      expect(res.status).toBe(200);
      expect(res.body.description).toBeNull();
    });

    it.each(['GET', 'PATCH', 'DELETE'] as const)(
      '%s /api/categories/:id validates 32-bit category ids',
      async (method) => {
        const send = (id: string, token?: string) => {
          const path = `/api/categories/${id}`;
          const agent = request(app.getHttpServer());
          const test =
            method === 'GET'
              ? agent.get(path)
              : method === 'PATCH'
                ? agent.patch(path).send({})
                : agent.delete(path);
          return token ? test.set('Authorization', `Bearer ${token}`) : test;
        };
        const token = getRoleToken(UserRole.Administrator);

        for (const id of ['2147483648', '9223372036854775807', '9007199254740991', '0']) {
          const res = await send(id, token);
          expect(res.status).toBe(400);
          expect(res.body.message).toBe('id must be a whole number from 1 to 2147483647');
        }

        for (const id of ['2147483647', '99999999']) {
          const res = await send(id, token);
          expect(res.status).toBe(404);
        }

        const unauthenticated = await send('2147483648');
        expect(unauthenticated.status).toBe(401);
      },
    );

    it.each(['PATCH', 'DELETE'] as const)(
      'Sales Staff gets 403 on %s /api/categories/2147483648 before id validation',
      async (method) => {
        const token = getRoleToken(UserRole.SalesStaff);
        const path = '/api/categories/2147483648';
        const req = request(app.getHttpServer());
        const res =
          method === 'PATCH'
            ? await req.patch(path).set('Authorization', `Bearer ${token}`).send({})
            : await req.delete(path).set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(403);
      },
    );

    it('GET /api/categories/999999 returns 404 Not Found', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/categories/999999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  describe('Category delete and deactivate rules (IMS-08.3 | FR-CAT-03)', () => {
    const tag = `IMS083-${Date.now()}`;
    let prisma: PrismaService;
    let adminId: bigint;

    // Creates a category through the API and returns its id
    const makeCategory = async (suffix: string): Promise<number> => {
      const res = await request(app.getHttpServer())
        .post('/api/categories')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: `${tag} ${suffix}` });
      return res.body.id;
    };

    // Adds a product straight in the database (there is no products API yet)
    const makeProduct = (categoryId: number, suffix: string, isActive: boolean) =>
      prisma.product.create({
        data: {
          sku: `${tag}-${suffix}`,
          name: `${tag} ${suffix}`,
          categoryId,
          purchasePrice: '10.00',
          sellingPrice: '15.00',
          isActive,
          createdBy: adminId,
        },
      });

    beforeAll(async () => {
      prisma = app.get(PrismaService);
      adminId = (await prisma.user.findFirstOrThrow({ where: { username: 'sadia' } })).id;
    });

    // remove everything this block created: products first, then the categories
    afterAll(async () => {
      await prisma.product.deleteMany({ where: { sku: { startsWith: tag } } });
      await prisma.category.deleteMany({ where: { name: { startsWith: tag } } });
    });

    it('deactivating a category that products use is allowed (200)', async () => {
      const id = await makeCategory('deactivate');
      await makeProduct(id, 'd1', true);

      const res = await request(app.getHttpServer())
        .patch(`/api/categories/${id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ isActive: false });

      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(false);
    });

    it('deleting a category with an active product returns 409 CATEGORY_IN_USE', async () => {
      const id = await makeCategory('active-product');
      await makeProduct(id, 'a1', true);

      const res = await request(app.getHttpServer())
        .delete(`/api/categories/${id}`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CATEGORY_IN_USE');
      expect(res.body.productCount).toBe(1);
    });

    it('deleting a category with only an inactive product returns 409 CATEGORY_IN_USE', async () => {
      const id = await makeCategory('inactive-product');
      await makeProduct(id, 'i1', false);

      const res = await request(app.getHttpServer())
        .delete(`/api/categories/${id}`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CATEGORY_IN_USE');
    });

    it('deleting an unused category returns 204 and the category is gone', async () => {
      const id = await makeCategory('unused');

      const res = await request(app.getHttpServer())
        .delete(`/api/categories/${id}`)
        .set('Authorization', `Bearer ${authToken}`);
      expect(res.status).toBe(204);

      const again = await request(app.getHttpServer())
        .get(`/api/categories/${id}`)
        .set('Authorization', `Bearer ${authToken}`);
      expect(again.status).toBe(404);
    });

    it('deleting a category that does not exist returns 404', async () => {
      const res = await request(app.getHttpServer())
        .delete('/api/categories/999999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });

    it('productCount in the list includes inactive products (IMS-08.4)', async () => {
      const id = await makeCategory('count');
      await makeProduct(id, 'c1', true);
      await makeProduct(id, 'c2', false);

      const res = await request(app.getHttpServer())
        .get('/api/categories')
        .set('Authorization', `Bearer ${authToken}`);

      const row = res.body.find((c: { id: number }) => c.id === id);
      expect(row.productCount).toBe(2);
    });
  });

  describe('Users API (/api/users)', () => {
    const tag = `IMS07-${Date.now()}`;
    const createdUsernames: string[] = [];
    let createdUserId: number;

    afterAll(async () => {
      const prisma = app.get(PrismaService);
      if (createdUsernames.length > 0) {
        const users = await prisma.user.findMany({
          where: { username: { in: createdUsernames } },
          select: { id: true },
        });
        for (const user of users) {
          await prisma.refreshToken.deleteMany({ where: { userId: user.id } });
          await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
        }
      }
    });

    it('validates the page parameter and accepts page 1', async () => {
      const adminToken = getRoleToken(UserRole.Administrator);
      for (const page of ['100000000000000000000', '1000000000000000']) {
        const res = await request(app.getHttpServer())
          .get(`/api/users?page=${page}`)
          .set('Authorization', `Bearer ${adminToken}`);
        const body = JSON.stringify(res.body).toLowerCase();
        expect(res.status).toBe(400);
        expect(body).toContain('page');
        expect(body).not.toContain('prisma');
        expect(body).not.toContain('stack');
        expect(body).not.toContain('skip');
      }

      const res = await request(app.getHttpServer())
        .get('/api/users?page=1')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.page).toBe(1);
    });

    it.each([
      ['page', '1.0'],
      ['page', '1e1'],
      ['page', '1.5'],
      ['page', 'abc'],
      ['page', ''],
      ['size', '1.0'],
      ['size', '1e1'],
      ['size', '1.5'],
      ['size', 'abc'],
      ['size', ''],
    ])('rejects non-digit users %s query value "%s"', async (field, value) => {
      const res = await request(app.getHttpServer())
        .get(`/api/users?${field}=${encodeURIComponent(value)}`)
        .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);

      expect(res.status).toBe(400);
      const message = [res.body.message].flat().join(' ');
      expect(message).toContain(field);
      expect(message).toMatch(/integer|whole number/i);
    });

    it('accepts digit-only users pagination and keeps a page past the end empty', async () => {
      const token = getRoleToken(UserRole.Administrator);
      const valid = await request(app.getHttpServer())
        .get('/api/users?page=1&size=20')
        .set('Authorization', `Bearer ${token}`);
      expect(valid.status).toBe(200);
      expect(valid.body).toMatchObject({ page: 1, size: 20 });

      const beyond = await request(app.getHttpServer())
        .get(`/api/users?page=${MAX_USERS_PAGE}&size=${MAX_USERS_PAGE_SIZE}`)
        .set('Authorization', `Bearer ${token}`);
      expect(beyond.status).toBe(200);
      expect(beyond.body).toMatchObject({
        items: [],
        page: MAX_USERS_PAGE,
        size: MAX_USERS_PAGE_SIZE,
      });
    });

    it('returns 403 for Sales Staff and 401 without a token', async () => {
      const loginRes = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ usernameOrEmail: 'rafi', password: 'Smart@1234' });
      const salesStaffToken = getRoleToken(
        UserRole.SalesStaff,
        loginRes.body.accessToken || loginRes.body.token,
      );
      const forbidden = await request(app.getHttpServer())
        .get('/api/users')
        .set('Authorization', `Bearer ${salesStaffToken}`);
      expect(forbidden.status).toBe(403);

      const unauthenticated = await request(app.getHttpServer()).get('/api/users');
      expect(unauthenticated.status).toBe(401);
    });

    it('rafi and mitu get 403 on every users route', async () => {
      for (const role of [UserRole.SalesStaff, UserRole.StoreStaff]) {
        const token = getRoleToken(role);
        const requests = [
          request(app.getHttpServer()).get('/api/users').set('Authorization', `Bearer ${token}`),
          request(app.getHttpServer()).get('/api/users/1').set('Authorization', `Bearer ${token}`),
          request(app.getHttpServer())
            .get('/api/users/1/audit')
            .set('Authorization', `Bearer ${token}`),
          request(app.getHttpServer())
            .post('/api/users')
            .set('Authorization', `Bearer ${token}`)
            .send({}),
          request(app.getHttpServer())
            .patch('/api/users/1')
            .set('Authorization', `Bearer ${token}`)
            .send({}),
        ];
        for (const pending of requests) {
          const res = await pending;
          expect(res.status).toBe(403);
          expect(res.body.code).toBe('FORBIDDEN_ROLE');
        }
      }
    });

    describe('IMS-07.03: user route ID validation', () => {
      const routes = [
        { method: 'GET', url: (id: string) => `/api/users/${id}` },
        { method: 'GET', url: (id: string) => `/api/users/${id}/audit` },
        { method: 'PATCH', url: (id: string) => `/api/users/${id}` },
      ] as const;

      const sendRequest = (method: 'GET' | 'PATCH', url: string, token?: string) => {
        const pending =
          method === 'PATCH'
            ? request(app.getHttpServer()).patch(url).send({ name: 'QA probe' })
            : request(app.getHttpServer()).get(url);
        return token ? pending.set('Authorization', `Bearer ${token}`) : pending;
      };

      const expectSafeErrorBody = (body: unknown) => {
        const serializedBody = (JSON.stringify(body) ?? '').toLowerCase();
        expect(serializedBody).not.toContain('prisma');
        expect(serializedBody).not.toContain('stack');
        expect(serializedBody).not.toMatch(
          /(?:[a-z]:\\|(?:^|[\s"'])\/(?:[^/\\\s]+[\\/])+)[^"'\s]*\.(?:ts|js|json|prisma)/i,
        );
      };

      it('rejects invalid IDs with 400 for all three routes', async () => {
        const token = getRoleToken(UserRole.Administrator);
        const invalidIds = [
          '9223372036854775807',
          '99999999999999999999',
          '9007199254740992',
          'abc',
          '0',
          '-1',
          '1.5',
        ];

        for (const id of invalidIds) {
          for (const route of routes) {
            const response = await sendRequest(route.method, route.url(id), token);
            expect(response.status, `${route.method} ${route.url(id)}`).toBe(400);
            expect([response.body.message].flat().join(' ')).toContain('id');
            expectSafeErrorBody(response.body);
          }
        }
      });

      it.each(['1.0', '1e0', '1e1', '1.5', '+1', '0', 'abc'])(
        'rejects non-whole user id "%s" on all user id routes',
        async (id) => {
          const token = getRoleToken(UserRole.Administrator);
          for (const route of routes) {
            const response = await sendRequest(route.method, route.url(id), token);
            expect(response.status, route.url(id)).toBe(400);
            expect(response.body.message).toMatch(/id.*whole number/i);
          }
        },
      );

      it('accepts an existing digit-only user id on both GET routes', async () => {
        const token = getRoleToken(UserRole.Administrator);
        const user = await app.get(PrismaService).user.findFirstOrThrow({
          where: { username: 'sadia' },
          select: { id: true },
        });
        for (const route of routes.slice(0, 2)) {
          const response = await sendRequest(route.method, route.url(String(user.id)), token);
          expect(response.status, route.url(String(user.id))).toBe(200);
        }
      });

      it('returns 404 for valid but nonexistent IDs on all three routes', async () => {
        const token = getRoleToken(UserRole.Administrator);

        for (const id of ['99999999', '9007199254740991']) {
          for (const route of routes) {
            const response = await sendRequest(route.method, route.url(id), token);
            expect(response.status, `${route.method} ${route.url(id)}`).toBe(404);
            expect([response.body.message].flat().join(' ')).toContain(`User ${id} not found`);
            expectSafeErrorBody(response.body);
          }
        }
      });

      it('checks role authorization before validating oversized IDs', async () => {
        const loginRes = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ usernameOrEmail: 'rafi', password: 'Smart@1234' });
        const token = getRoleToken(
          UserRole.SalesStaff,
          loginRes.body.accessToken || loginRes.body.token,
        );

        for (const route of routes) {
          const oversizedId = '9223372036854775807';
          const response = await sendRequest(route.method, route.url(oversizedId), token);
          expect(response.status, `${route.method} ${route.url(oversizedId)}`).toBe(403);
          expectSafeErrorBody(response.body);
        }
      });

      it('requires authentication for all three routes', async () => {
        for (const route of routes) {
          const oversizedId = '9223372036854775807';
          const response = await sendRequest(route.method, route.url(oversizedId));
          expect(response.status, `${route.method} ${route.url(oversizedId)}`).toBe(401);
          expectSafeErrorBody(response.body);
        }
      });
    });

    it('sadia can create a user and the created user can log in', async () => {
      const username = `${tag}-create`.toLowerCase();
      createdUsernames.push(username);
      const temporaryPassword = 'Temporary!1';

      const createRes = await request(app.getHttpServer())
        .post('/api/users')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: 'IMS07 Created User',
          username,
          email: `${tag}@example.local`.toLowerCase(),
          role: UserRole.SalesStaff,
          temporaryPassword,
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.username).toBe(username);
      expect(createRes.body.mustResetPw).toBe(true);
      expect(createRes.body).not.toHaveProperty('passwordHash');
      expect(createRes.body).not.toHaveProperty('temporaryPassword');
      createdUserId = createRes.body.id;

      const loginRes = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ usernameOrEmail: username, password: temporaryPassword });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.user.username).toBe(username);
      expect(loginRes.body.user.mustResetPassword).toBe(true);
      expect(loginRes.body.user).not.toHaveProperty('passwordHash');
    });

    it('rejects null values in user updates without changing the user', async () => {
      const username = `${tag}-null-patch`.toLowerCase();
      createdUsernames.push(username);
      const prisma = app.get(PrismaService);

      try {
        const createRes = await request(app.getHttpServer())
          .post('/api/users')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            name: 'IMS07 Null Patch User',
            username,
            email: `${tag}-null-patch@example.local`.toLowerCase(),
            role: UserRole.SalesStaff,
            temporaryPassword: 'Temporary!1',
          });
        expect(createRes.status).toBe(201);
        const userId = createRes.body.id;

        const beforeRes = await request(app.getHttpServer())
          .get(`/api/users/${userId}`)
          .set('Authorization', `Bearer ${authToken}`);
        expect(beforeRes.status).toBe(200);

        for (const update of [
          { name: null },
          { email: null },
          { role: null },
          { isActive: null },
        ]) {
          const patchRes = await request(app.getHttpServer())
            .patch(`/api/users/${userId}`)
            .set('Authorization', `Bearer ${authToken}`)
            .send(update);
          expect(patchRes.status).toBe(400);
          expect(patchRes.body.error).toBe('Bad Request');
          expect(Array.isArray(patchRes.body.message)).toBe(true);

          const afterRes = await request(app.getHttpServer())
            .get(`/api/users/${userId}`)
            .set('Authorization', `Bearer ${authToken}`);
          expect(afterRes.status).toBe(200);
          expect(afterRes.body).toEqual(beforeRes.body);
        }

        const validPatchRes = await request(app.getHttpServer())
          .patch(`/api/users/${userId}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ name: 'IMS07 Valid Patch User' });
        expect(validPatchRes.status).toBe(200);
        expect(validPatchRes.body.name).toBe('IMS07 Valid Patch User');
      } finally {
        await prisma.user.updateMany({
          where: { username },
          data: { isActive: false },
        });
      }
    });

    it('sadia can edit and deactivate the created user', async () => {
      expect(createdUserId).toBeDefined();

      const editRes = await request(app.getHttpServer())
        .patch(`/api/users/${createdUserId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'IMS07 Updated User', role: UserRole.StoreStaff });
      expect(editRes.status).toBe(200);
      expect(editRes.body.name).toBe('IMS07 Updated User');
      expect(editRes.body.role).toBe(UserRole.StoreStaff);

      const deactivateRes = await request(app.getHttpServer())
        .patch(`/api/users/${createdUserId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ isActive: false });
      expect(deactivateRes.status).toBe(200);
      expect(deactivateRes.body.isActive).toBe(false);

      const reactivateRes = await request(app.getHttpServer())
        .patch(`/api/users/${createdUserId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ isActive: true });
      expect(reactivateRes.status).toBe(200);
      expect(reactivateRes.body.isActive).toBe(true);

      const auditRes = await request(app.getHttpServer())
        .get(`/api/users/${createdUserId}/audit`)
        .set('Authorization', `Bearer ${authToken}`);
      expect(auditRes.status).toBe(200);
      const items = auditRes.body.items;
      expect(items.map((item: { action: string }) => item.action)).toEqual([
        'USER_REACTIVATED',
        'USER_DEACTIVATED',
        'USER_UPDATED',
        'ROLE_CHANGED',
        'USER_CREATED',
      ]);

      const prisma = app.get(PrismaService);
      const sadia = await prisma.user.findFirstOrThrow({ where: { username: 'sadia' } });
      expect(
        items.every(
          (item: { actorUserId: number; actorName: string }) =>
            item.actorUserId === Number(sadia.id) && item.actorName === 'sadia',
        ),
      ).toBe(true);
      expect(items[0].before).toEqual({ isActive: false });
      expect(items[0].after).toEqual({ isActive: true });
      expect(items[1].before).toEqual({ isActive: true });
      expect(items[1].after).toEqual({ isActive: false });
      expect(items[2].before).toEqual({ name: 'IMS07 Created User' });
      expect(items[2].after).toEqual({ name: 'IMS07 Updated User' });
      expect(items[3].before).toEqual({ role: UserRole.SalesStaff });
      expect(items[3].after).toEqual({ role: UserRole.StoreStaff });
      expect(items[4].before).toBeNull();
      expect(items[4].after).toEqual({
        id: createdUserId,
        name: 'IMS07 Created User',
        username: `${tag}-create`.toLowerCase(),
        email: `${tag}@example.local`.toLowerCase(),
        role: UserRole.SalesStaff,
        isActive: true,
      });
      expect(items[4].after).not.toHaveProperty('passwordHash');
      expect(items[4].after).not.toHaveProperty('temporaryPassword');
    });

    it('deactivated users cannot log in, refresh, or use access tokens, and can log in after reactivation', async () => {
      const prisma = app.get(PrismaService);
      const rafi = await prisma.user.findFirstOrThrow({ where: { username: 'rafi' } });

      try {
        const loginRes = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ usernameOrEmail: 'rafi', password: 'Smart@1234' });
        expect(loginRes.status).toBe(200);

        const rafiRefreshCookie = loginRes.headers['set-cookie']?.find((cookie) =>
          cookie.startsWith('refreshToken='),
        );
        expect(rafiRefreshCookie).toBeDefined();
        const rafiRefreshToken =
          rafiRefreshCookie?.split(';', 1)[0].slice('refreshToken='.length) ?? '';

        const deactivateRes = await request(app.getHttpServer())
          .patch(`/api/users/${rafi.id}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ isActive: false });
        expect(deactivateRes.status).toBe(200);

        for (const password of ['Smart@1234', 'WrongPassword999']) {
          const rejectedLogin = await request(app.getHttpServer())
            .post('/api/auth/login')
            .send({ usernameOrEmail: 'rafi', password });
          expect(rejectedLogin.status).toBe(401);
          expect(rejectedLogin.body.message).toBe('Invalid username or password');
        }

        const rejectedRefresh = await request(app.getHttpServer())
          .post('/api/auth/refresh')
          .send({ refreshToken: rafiRefreshToken });
        expect(rejectedRefresh.status).toBe(401);
        expect(rejectedRefresh.body.message).toBe('Invalid or expired refresh token');

        const userTokens = await prisma.refreshToken.findMany({
          where: { userId: rafi.id },
        });
        expect(userTokens.length).toBeGreaterThan(0);
        expect(userTokens.every((token) => token.revokedAt !== null)).toBe(true);

        for (const path of ['/api/auth/me', '/api/categories']) {
          const rejectedRequest = await request(app.getHttpServer())
            .get(path)
            .set('Authorization', `Bearer ${loginRes.body.accessToken}`);
          expect(rejectedRequest.status).toBe(401);
        }

        const reactivateRes = await request(app.getHttpServer())
          .patch(`/api/users/${rafi.id}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ isActive: true });
        expect(reactivateRes.status).toBe(200);

        const reactivatedLogin = await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ usernameOrEmail: 'rafi', password: 'Smart@1234' });
        expect(reactivatedLogin.status).toBe(200);
        expect(reactivatedLogin.body.user.username).toBe('rafi');
        expect(reactivatedLogin.body.user.mustResetPassword).toEqual(expect.any(Boolean));
      } finally {
        await prisma.user.update({
          where: { id: rafi.id },
          data: { isActive: true },
        });
      }
    });

    it('duplicate username and email differing only by case return 409', async () => {
      const username = `${tag}-duplicate`.toLowerCase();
      const email = `${tag}-duplicate@example.local`.toLowerCase();
      createdUsernames.push(username);
      const body = {
        name: 'Duplicate Test',
        username,
        email,
        role: UserRole.StoreStaff,
        temporaryPassword: 'Temporary!1',
      };
      const first = await request(app.getHttpServer())
        .post('/api/users')
        .set('Authorization', `Bearer ${authToken}`)
        .send(body);
      expect(first.status).toBe(201);

      const secondUsername = await request(app.getHttpServer())
        .post('/api/users')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ ...body, email: `${tag}-other@example.local`, username: username.toUpperCase() });
      expect(secondUsername.status).toBe(409);
      expect(secondUsername.body.code).toBe('USERNAME_TAKEN');

      const secondEmail = await request(app.getHttpServer())
        .post('/api/users')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          ...body,
          username: `${tag}-other`,
          email: email.toUpperCase(),
        });
      expect(secondEmail.status).toBe(409);
      expect(secondEmail.body.code).toBe('EMAIL_TAKEN');
    });
  });

  describe('Suppliers API (/api/suppliers)', () => {
    const tag = `IMS14-${Date.now()}`;
    let phoneSequence = 0;
    const nextPhone = () =>
      `01${String((Date.now() + phoneSequence++) % 1_000_000_000).padStart(9, '0')}`;

    afterEach(async () => {
      const prisma = app.get(PrismaService);
      await prisma.supplier.deleteMany({ where: { name: { startsWith: tag } } });
    });

    it.each([UserRole.Administrator, UserRole.StoreStaff])(
      '%s can create, list, get, update, and deactivate a supplier',
      async (role) => {
        const phone = nextPhone();
        const name = `${tag}-${role}-${phone}`;
        const token = getRoleToken(role);
        const createRes = await request(app.getHttpServer())
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${token}`)
          .send({
            name,
            contactPerson: '  Test Contact  ',
            phone: ` ${phone} `,
            email: '  supplier@example.local  ',
            address: '  Dhaka  ',
          });

        expect(createRes.status).toBe(201);
        expect(createRes.body).toMatchObject({
          name,
          contactPerson: 'Test Contact',
          phone,
          email: 'supplier@example.local',
          address: 'Dhaka',
          isActive: true,
        });
        expect(createRes.body.id).toEqual(expect.any(Number));
        const supplierId = createRes.body.id;

        const listRes = await request(app.getHttpServer())
          .get('/api/suppliers?status=active&page=1&size=100')
          .set('Authorization', `Bearer ${token}`);
        expect(listRes.status).toBe(200);
        expect(listRes.body).toMatchObject({ page: 1, size: 100 });
        expect(listRes.body.items.some((item: { id: number }) => item.id === supplierId)).toBe(
          true,
        );

        const getRes = await request(app.getHttpServer())
          .get(`/api/suppliers/${supplierId}`)
          .set('Authorization', `Bearer ${token}`);
        expect(getRes.status).toBe(200);
        expect(getRes.body.id).toBe(supplierId);

        const updateRes = await request(app.getHttpServer())
          .patch(`/api/suppliers/${supplierId}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ name: `${name}-updated`, address: 'Updated address' });
        expect(updateRes.status).toBe(200);
        expect(updateRes.body.name).toBe(`${name}-updated`);
        expect(updateRes.body.address).toBe('Updated address');

        const deactivateRes = await request(app.getHttpServer())
          .patch(`/api/suppliers/${supplierId}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ isActive: false });
        expect(deactivateRes.status).toBe(200);
        expect(deactivateRes.body.isActive).toBe(false);
      },
    );

    it('validates page bounds without attempting unsafe supplier offsets', async () => {
      const adminToken = getRoleToken(UserRole.Administrator);
      const pageAtLimit = await request(app.getHttpServer())
        .get(`/api/suppliers?page=${MAX_PAGE}&size=${MAX_PAGE_SIZE}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(pageAtLimit.status).toBe(200);
      expect(pageAtLimit.body).toMatchObject({ page: MAX_PAGE, size: MAX_PAGE_SIZE });
      expect(pageAtLimit.body.items).toEqual([]);

      const invalidPages = ['100000000000000000000', String(MAX_PAGE + 1), '0', '-1', 'abc', '1.5'];
      for (const page of invalidPages) {
        const response = await request(app.getHttpServer())
          .get(`/api/suppliers?page=${encodeURIComponent(page)}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(response.status, `page=${page}`).toBe(400);
        if (page === '100000000000000000000') {
          expect([response.body.message].flat().join(' ')).toContain('page');
        }
      }

      for (const page of [1, 2]) {
        const response = await request(app.getHttpServer())
          .get(`/api/suppliers?page=${page}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(response.status, `page=${page}`).toBe(200);
      }

      const loginRes = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ usernameOrEmail: 'rafi', password: 'Smart@1234' });
      const token = getRoleToken(
        UserRole.SalesStaff,
        loginRes.body.accessToken || loginRes.body.token,
      );
      const forbidden = await request(app.getHttpServer())
        .get('/api/suppliers?page=100000000000000000000')
        .set('Authorization', `Bearer ${token}`);
      expect(forbidden.status).toBe(403);
    });

    it.each([
      ['page', '1.0'],
      ['page', '1e1'],
      ['page', '1.5'],
      ['page', 'abc'],
      ['page', ''],
      ['size', '1.0'],
      ['size', '1e1'],
      ['size', '1.5'],
      ['size', 'abc'],
      ['size', ''],
    ])('rejects non-digit suppliers %s query value "%s"', async (field, value) => {
      const res = await request(app.getHttpServer())
        .get(`/api/suppliers?${field}=${encodeURIComponent(value)}`)
        .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);

      expect(res.status).toBe(400);
      const message = [res.body.message].flat().join(' ');
      expect(message).toContain(field);
      expect(message).toMatch(/integer|whole number/i);
    });

    it.each(['1.0', '1e0', '1e1', '1.5', '+1', '0', 'abc'])(
      '/api/suppliers/%s rejects a non-whole id for GET and PATCH',
      async (id) => {
        const res = await request(app.getHttpServer())
          .get(`/api/suppliers/${id}`)
          .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`);

        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/id.*whole number/i);

        const patch = await request(app.getHttpServer())
          .patch(`/api/suppliers/${id}`)
          .set('Authorization', `Bearer ${getRoleToken(UserRole.Administrator)}`)
          .send({});
        expect(patch.status).toBe(400);
        expect(patch.body.message).toMatch(/id.*whole number/i);
      },
    );

    it('searches suppliers by partial name and phone and restricts search to Store Staff', async () => {
      const salesStaffLogin = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ usernameOrEmail: 'rafi', password: 'Smart@1234' });
      const salesStaffToken = getRoleToken(
        UserRole.SalesStaff,
        salesStaffLogin.body.accessToken || salesStaffLogin.body.token,
      );
      const storeToken = getRoleToken(UserRole.StoreStaff);
      const firstPhone = nextPhone();
      const secondPhone = nextPhone();
      const namePart = `${tag}-search-name`;
      const suppliers = [
        { name: `${namePart}-first`, phone: firstPhone },
        { name: `${tag}-phone-search-second`, phone: secondPhone },
      ];

      for (const supplier of suppliers) {
        const created = await request(app.getHttpServer())
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${storeToken}`)
          .send(supplier);
        expect(created.status).toBe(201);
      }

      const byName = await request(app.getHttpServer())
        .get('/api/suppliers')
        .query({ q: namePart })
        .set('Authorization', `Bearer ${storeToken}`);
      expect(byName.status).toBe(200);
      expect(byName.body).toMatchObject({
        items: expect.arrayContaining([expect.objectContaining({ name: suppliers[0].name })]),
      });

      const byPhone = await request(app.getHttpServer())
        .get('/api/suppliers')
        .query({ q: secondPhone.slice(2, 8) })
        .set('Authorization', `Bearer ${storeToken}`);
      expect(byPhone.status).toBe(200);
      expect(byPhone.body.items).toEqual(
        expect.arrayContaining([expect.objectContaining({ phone: secondPhone })]),
      );

      const unknown = await request(app.getHttpServer())
        .get('/api/suppliers')
        .query({ q: `${tag}-unknown-search-term` })
        .set('Authorization', `Bearer ${storeToken}`);
      expect(unknown.status).toBe(200);
      expect(unknown.body).toMatchObject({ items: [], total: 0 });

      const salesStaff = await request(app.getHttpServer())
        .get('/api/suppliers')
        .query({ q: namePart })
        .set('Authorization', `Bearer ${salesStaffToken}`);
      expect(salesStaff.status).toBe(403);
    });

    it('validates phone and email and stores a blank email as null', async () => {
      const token = getRoleToken(UserRole.Administrator);
      const invalidPhone = await request(app.getHttpServer())
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `${tag}-invalid-phone`, phone: '+8801712345678' });
      expect(invalidPhone.status).toBe(400);
      expect(invalidPhone.body.message).toContain('Phone must be 11 digits and start with 01');

      const created = await request(app.getHttpServer())
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `${tag}-blank-email`, phone: nextPhone(), email: '  ' });
      expect(created.status).toBe(201);
      expect(created.body.email).toBeNull();

      const invalidEmail = await request(app.getHttpServer())
        .patch(`/api/suppliers/${created.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ email: 'not-an-email' });
      expect(invalidEmail.status).toBe(400);
      expect(invalidEmail.body.message).toContain('Enter a valid email address');

      const invalidUpdatePhone = await request(app.getHttpServer())
        .patch(`/api/suppliers/${created.body.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ phone: '02712345678' });
      expect(invalidUpdatePhone.status).toBe(400);
      expect(invalidUpdatePhone.body.message).toContain(
        'Phone must be 11 digits and start with 01',
      );
    });

    it('validates nullable update fields and allows clearing optional values and toggling isActive', async () => {
      const token = getRoleToken(UserRole.Administrator);
      const phone = nextPhone();
      const name = `${tag}-update-null-fields-${phone}`;
      const created = await request(app.getHttpServer())
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${token}`)
        .send({ name, phone });
      expect(created.status).toBe(201);
      const supplierId = created.body.id;

      const beforeNullIsActive = await request(app.getHttpServer())
        .get(`/api/suppliers/${supplierId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(beforeNullIsActive.status).toBe(200);

      const nullIsActive = await request(app.getHttpServer())
        .patch(`/api/suppliers/${supplierId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ isActive: null });
      expect(nullIsActive.status).toBe(400);
      expect([nullIsActive.body.message].flat().join(' ')).toMatch(/isActive/i);

      const afterNullIsActive = await request(app.getHttpServer())
        .get(`/api/suppliers/${supplierId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(afterNullIsActive.status).toBe(200);
      expect(afterNullIsActive.body.isActive).toBe(beforeNullIsActive.body.isActive);
      expect(afterNullIsActive.body.updatedAt).toBe(beforeNullIsActive.body.updatedAt);

      const nullName = await request(app.getHttpServer())
        .patch(`/api/suppliers/${supplierId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: null });
      expect(nullName.status).toBe(400);
      expect([nullName.body.message].flat().join(' ')).toMatch(/name/i);

      const nullPhone = await request(app.getHttpServer())
        .patch(`/api/suppliers/${supplierId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ phone: null });
      expect(nullPhone.status).toBe(400);
      expect([nullPhone.body.message].flat().join(' ')).toMatch(/phone/i);

      for (const field of ['email', 'contactPerson', 'address'] as const) {
        const cleared = await request(app.getHttpServer())
          .patch(`/api/suppliers/${supplierId}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ [field]: null });
        expect(cleared.status).toBe(200);
        expect(cleared.body[field]).toBeNull();
      }

      for (const isActive of [false, true]) {
        const updated = await request(app.getHttpServer())
          .patch(`/api/suppliers/${supplierId}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ isActive });
        expect(updated.status).toBe(200);
        expect(updated.body.isActive).toBe(isActive);
      }
    });

    it('warns about duplicate names and permits confirmed duplicates', async () => {
      const token = getRoleToken(UserRole.Administrator);
      const name = `${tag}-duplicate`;
      const existing = await request(app.getHttpServer())
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${token}`)
        .send({ name, phone: nextPhone() });
      expect(existing.status).toBe(201);

      const duplicate = await request(app.getHttpServer())
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `  ${name.toUpperCase()}  `, phone: nextPhone() });
      expect(duplicate.status).toBe(409);
      expect(duplicate.body).toEqual({
        code: 'SUPPLIER_NAME_EXISTS',
        message:
          'A supplier with this name already exists. Send confirmDuplicate=true to save anyway.',
        existing: { id: existing.body.id, name, isActive: true },
      });

      const confirmed = await request(app.getHttpServer())
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${token}`)
        .send({ name, phone: nextPhone(), confirmDuplicate: true });
      expect(confirmed.status).toBe(201);
    });

    it('warns on updates to existing or inactive supplier names, but not its own name', async () => {
      const token = getRoleToken(UserRole.Administrator);
      const existingName = `${tag}-existing`;
      const targetName = `${tag}-target`;
      const inactiveName = `${tag}-inactive`;

      try {
        const existing = await request(app.getHttpServer())
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${token}`)
          .send({ name: existingName, phone: nextPhone() });
        expect(existing.status).toBe(201);

        const target = await request(app.getHttpServer())
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${token}`)
          .send({ name: targetName, phone: nextPhone() });
        expect(target.status).toBe(201);

        const sameName = await request(app.getHttpServer())
          .patch(`/api/suppliers/${target.body.id}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ name: target.body.name });
        expect(sameName.status).toBe(200);

        const duplicate = await request(app.getHttpServer())
          .patch(`/api/suppliers/${target.body.id}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ name: existingName });
        expect(duplicate.status).toBe(409);
        expect(duplicate.body).toMatchObject({
          code: 'SUPPLIER_NAME_EXISTS',
          existing: { id: existing.body.id, name: existingName, isActive: true },
        });

        const confirmedUpdate = await request(app.getHttpServer())
          .patch(`/api/suppliers/${target.body.id}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ name: existingName, confirmDuplicate: true });
        expect(confirmedUpdate.status).toBe(200);
        expect(confirmedUpdate.body.name).toBe(existingName);

        const inactive = await request(app.getHttpServer())
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${token}`)
          .send({ name: inactiveName, phone: nextPhone() });
        expect(inactive.status).toBe(201);

        const deactivate = await request(app.getHttpServer())
          .patch(`/api/suppliers/${inactive.body.id}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ isActive: false });
        expect(deactivate.status).toBe(200);

        const inactiveDuplicate = await request(app.getHttpServer())
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${token}`)
          .send({ name: inactiveName, phone: nextPhone() });
        expect(inactiveDuplicate.status).toBe(409);
        expect(inactiveDuplicate.body.existing).toMatchObject({
          id: inactive.body.id,
          isActive: false,
        });
      } finally {
        await app.get(PrismaService).supplier.deleteMany({
          where: { name: { in: [existingName, targetName, inactiveName] } },
        });
      }
    });

    it('rafi receives 403 on every supplier route', async () => {
      const loginRes = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ usernameOrEmail: 'rafi', password: 'Smart@1234' });
      const token = getRoleToken(
        UserRole.SalesStaff,
        loginRes.body.accessToken || loginRes.body.token,
      );
      const requests = [
        {
          method: 'GET',
          url: '/api/suppliers',
          pending: request(app.getHttpServer())
            .get('/api/suppliers')
            .set('Authorization', `Bearer ${token}`),
        },
        {
          method: 'GET',
          url: '/api/suppliers/1',
          pending: request(app.getHttpServer())
            .get('/api/suppliers/1')
            .set('Authorization', `Bearer ${token}`),
        },
        {
          method: 'POST',
          url: '/api/suppliers',
          pending: request(app.getHttpServer())
            .post('/api/suppliers')
            .set('Authorization', `Bearer ${token}`)
            .send({ name: `${tag}-forbidden`, phone: nextPhone() }),
        },
        {
          method: 'PATCH',
          url: '/api/suppliers/1',
          pending: request(app.getHttpServer())
            .patch('/api/suppliers/1')
            .set('Authorization', `Bearer ${token}`)
            .send({ isActive: false }),
        },
      ];

      for (const { method, url, pending } of requests) {
        const res = await pending;
        expect(res.status, `${method} ${url}`).toBe(403);
        expect(res.body.code).toBe('FORBIDDEN_ROLE');
      }
    });

    it('rejects unauthenticated requests on every supplier route with 401', async () => {
      const requests = [
        request(app.getHttpServer()).get('/api/suppliers'),
        request(app.getHttpServer()).get('/api/suppliers/1'),
        request(app.getHttpServer())
          .post('/api/suppliers')
          .send({ name: `${tag}-unauthenticated`, phone: nextPhone() }),
        request(app.getHttpServer()).patch('/api/suppliers/1').send({ isActive: false }),
      ];

      for (const pending of requests) {
        const res = await pending;
        expect(res.status).toBe(401);
      }
    });
  });

  describe('Inventory API (GET /api/inventory)', () => {
    it('returns seeded products with stock information', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/inventory')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    });

    // A fresh login: earlier tests in this file revoke the shared role tokens
    const freshToken = async (username: string) => {
      const login = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ usernameOrEmail: username, password: 'Smart@1234' });
      expect(login.status).toBe(200);
      return login.body.accessToken as string;
    };

    // SEC10-1 (NFR-SEC-01, BA decision on IMS-12): Sales Staff must not read purchase prices or
    // inactive products through this older route
    it('refuses Sales Staff with 403 and sends no product data', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/inventory')
        .set('Authorization', `Bearer ${await freshToken('rafi')}`);

      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('purchasePrice');
      expect(res.body.data).toBeUndefined();
    });

    it('still answers Store Staff with the product list', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/inventory')
        .set('Authorization', `Bearer ${await freshToken('mitu')}`);

      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Sales API (GET /api/sales)', () => {
    it('returns sales transaction records', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/sales')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
    });
  });
});
