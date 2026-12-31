import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupSwagger } from '../src/docs/setup-swagger';

// Every test starts the whole app, which can pass the 5 s default on a slow machine or in CI
vi.setConfig({ testTimeout: 30_000 });

// Version of the Swagger UI files that came with @nestjs/swagger; the CDN links in setup-swagger.ts must use the same one
const swaggerUiVersion: string = createRequire(__filename)('swagger-ui-dist/package.json').version;

// Swagger page at /api/docs: on only when ENABLE_API_DOCS is exactly "true"
describe('API documentation page', () => {
  let app: INestApplication | undefined;
  const originalFlag = process.env.ENABLE_API_DOCS;

  // Sets or removes the flag; used before each app start and to restore it after
  const setFlag = (value: string | undefined) => {
    if (value === undefined) delete process.env.ENABLE_API_DOCS;
    else process.env.ENABLE_API_DOCS = value;
  };

  // Starts the app the same way main.ts does; used by every test below
  const startApp = async (flag: string | undefined) => {
    setFlag(flag);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    setupSwagger(app);
    await app.init();
    return request(app.getHttpServer());
  };

  afterEach(async () => {
    await app?.close();
    app = undefined;
    setFlag(originalFlag);
  });

  it.each([undefined, 'false', 'TRUE', '1'])('is off when the flag is %s', async (flag) => {
    const http = await startApp(flag);

    expect((await http.get('/api/docs')).status).toBe(404);
    expect((await http.get('/api/docs-json')).status).toBe(404);
  });

  it('serves the page and lists the routes when the flag is "true"', async () => {
    const http = await startApp('true');

    const page = await http.get('/api/docs');
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');

    const json = await http.get('/api/docs-json');
    expect(json.status).toBe(200);
    const paths = json.body.paths as Record<string, object>;
    expect(Object.keys(paths)).toEqual(
      expect.arrayContaining([
        '/api/health',
        '/api/auth/login',
        '/api/customers',
        '/api/inventory/stock',
        '/api/stock-movements',
        '/api/sales',
      ]),
    );
    // One entry per method and path; 31 routes on master today
    const routeCount = Object.values(paths).reduce((sum, m) => sum + Object.keys(m).length, 0);
    expect(routeCount).toBeGreaterThanOrEqual(31);
  });

  // Vercel does not ship the Swagger UI files with the backend, so the page loaded blank on staging (18 Dec)
  it('loads the page style and scripts from the CDN at the installed Swagger UI version', async () => {
    const http = await startApp('true');

    const html = (await http.get('/api/docs')).text;
    const cdn = `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${swaggerUiVersion}`;
    expect(html).toContain(`${cdn}/swagger-ui.css`);
    expect(html).toContain(`${cdn}/swagger-ui-bundle.js`);
    expect(html).toContain(`${cdn}/swagger-ui-standalone-preset.js`);
  });

  it('shows on each route who can call it', async () => {
    const http = await startApp('true');
    const { paths } = (await http.get('/api/docs-json')).body;

    expect(paths['/api/health'].get.description).toContain('Public (no login needed)');
    expect(paths['/api/auth/me'].get.description).toContain('Any signed-in user');
    expect(paths['/api/sales'].get.description).toContain('Administrator, Sales Staff');
    expect(paths['/api/stock-movements'].get.description).toContain('Administrator');
    expect(paths['/api/stock-movements'].get.description).not.toContain('Store Staff');
    expect(paths['/api/stock-movements'].get.description).not.toContain('Sales Staff');
    // No route may be left without the line
    for (const methods of Object.values(paths)) {
      for (const operation of Object.values(methods as object)) {
        expect(operation.description).toContain('Who can call it:');
      }
    }
  });

  // Routes like /api/purchase-orders/{id} read the id with RawParam, which Swagger does not detect:
  // the page showed "No parameters" and the id could not be typed (bug found by TC-POA-017)
  it('lists every {name} of a route path as a path parameter', async () => {
    const http = await startApp('true');
    const { paths } = (await http.get('/api/docs-json')).body;

    const missing: string[] = [];
    for (const [path, methods] of Object.entries(paths as Record<string, object>)) {
      const names = [...path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
      for (const [method, operation] of Object.entries(methods)) {
        const listed = (operation.parameters ?? [])
          .filter((p: { in: string }) => p.in === 'path')
          .map((p: { name: string }) => p.name);
        for (const name of names.filter((n) => !listed.includes(n))) {
          missing.push(`${method.toUpperCase()} ${path} has no "${name}" parameter`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('shows the id as a required whole number', async () => {
    const http = await startApp('true');
    const { paths } = (await http.get('/api/docs-json')).body;

    const id = paths['/api/purchase-orders/{id}'].get.parameters.find(
      (p: { name: string }) => p.name === 'id',
    );
    expect(id).toMatchObject({ in: 'path', required: true, schema: { type: 'integer' } });
  });

  // These two are public to the guard, but still answer 401 without a token
  it('says which token refresh and logout need', async () => {
    const http = await startApp('true');
    const { paths } = (await http.get('/api/docs-json')).body;

    expect(paths['/api/auth/refresh'].post.description).toContain('Needs a refresh token');
    expect(paths['/api/auth/logout'].post.description).toContain('Needs a token');
  });

  it('lists the request fields of the customer routes', async () => {
    const http = await startApp('true');
    const { components } = (await http.get('/api/docs-json')).body;

    const create = components.schemas.CreateCustomerDto;
    expect(Object.keys(create.properties).sort()).toEqual(['address', 'email', 'name', 'phone']);
    expect(create.required.sort()).toEqual(['name', 'phone']);

    const update = components.schemas.UpdateCustomerDto;
    expect(Object.keys(update.properties).sort()).toEqual([
      'address',
      'email',
      'isActive',
      'name',
      'phone',
    ]);
    // Every field of an update may be left out
    expect(update.required).toBeUndefined();
  });

  it('lists the request fields of the supplier routes', async () => {
    const http = await startApp('true');
    const { components, paths } = (await http.get('/api/docs-json')).body;

    const create = components.schemas.CreateSupplierDto;
    expect(Object.keys(create.properties).sort()).toEqual([
      'address',
      'confirmDuplicate',
      'contactPerson',
      'email',
      'name',
      'phone',
    ]);
    expect(create.required.sort()).toEqual(['name', 'phone']);

    const update = components.schemas.UpdateSupplierDto;
    expect(Object.keys(update.properties).sort()).toEqual([
      'address',
      'confirmDuplicate',
      'contactPerson',
      'email',
      'isActive',
      'name',
      'phone',
    ]);
    // Every field of an update may be left out
    expect(update.required).toBeUndefined();

    // The customer list takes the same search fields as the supplier list, plus sort (IMS-17 sort bug)
    const queryNames = (path: string) =>
      paths[path].get.parameters
        .filter((p: { in: string }) => p.in === 'query')
        .map((p: { name: string }) => p.name)
        .sort();
    expect(queryNames('/api/suppliers')).toEqual(['page', 'q', 'size', 'status']);
    expect(queryNames('/api/customers')).toEqual(['page', 'q', 'size', 'sort', 'status']);
    for (const path of ['/api/suppliers', '/api/customers']) {
      const query = paths[path].get.parameters.filter((p: { in: string }) => p.in === 'query');
      expect(query.every((p: { required: boolean }) => !p.required)).toBe(true);
    }
  });

  it('lists the request fields of the other routes', async () => {
    const http = await startApp('true');
    const { components, paths } = (await http.get('/api/docs-json')).body;

    // Field names of a JSON body; "name*" means the field is required
    const bodyFields = (dto: string) => {
      const schema = components.schemas[dto];
      const required: string[] = schema?.required ?? [];
      return Object.keys(schema?.properties ?? {})
        .map((name) => (required.includes(name) ? `${name}*` : name))
        .sort();
    };
    // Field names of a GET query string, marked the same way
    const queryFields = (path: string) =>
      (paths[path].get.parameters ?? [])
        .filter((p: { in: string }) => p.in === 'query')
        .map((p: { name: string; required: boolean }) => (p.required ? `${p.name}*` : p.name))
        .sort();

    expect({
      createCategory: bodyFields('CreateCategoryDto'),
      updateCategory: bodyFields('UpdateCategoryDto'),
      listCategories: queryFields('/api/categories'),
      createProduct: bodyFields('CreateProductDto'),
      updateProduct: bodyFields('UpdateProductDto'),
      listProducts: queryFields('/api/products'),
      createUser: bodyFields('CreateUserDto'),
      updateUser: bodyFields('UpdateUserDto'),
      listUsers: queryFields('/api/users'),
      listStock: queryFields('/api/inventory/stock'),
      listStockMovements: queryFields('/api/stock-movements'),
      login: bodyFields('LoginDto'),
      refresh: bodyFields('RefreshDto'),
    }).toEqual({
      createCategory: ['description', 'name*'],
      updateCategory: ['description', 'isActive', 'name'],
      listCategories: ['status'],
      createProduct: [
        'categoryId*',
        'minStock*',
        'name*',
        'purchasePrice*',
        'sellingPrice*',
        'sku*',
      ],
      updateProduct: [
        'categoryId',
        'isActive',
        'minStock',
        'name',
        'purchasePrice',
        'sellingPrice',
        'sku',
      ],
      listProducts: ['categoryId', 'lowStock', 'order', 'page', 'pageSize', 'q', 'sort', 'status'],
      createUser: ['email*', 'name*', 'role*', 'temporaryPassword*', 'username*'],
      updateUser: ['email', 'isActive', 'name', 'role'],
      listUsers: ['page', 'q', 'role', 'size', 'status'],
      listStock: ['categoryId', 'lowStock', 'page', 'pageSize', 'q', 'status'],
      listStockMovements: ['from', 'page', 'pageSize', 'productId', 'to', 'type', 'userId'],
      login: ['password*', 'username', 'usernameOrEmail'],
      refresh: ['refreshToken'],
    });

    // Logout has no DTO class. Refresh and logout also work with the cookie alone
    const logoutBody = paths['/api/auth/logout'].post.requestBody;
    const logoutSchema = logoutBody?.content?.['application/json']?.schema;
    expect(Object.keys(logoutSchema?.properties ?? {})).toEqual(['refreshToken']);
    expect(logoutBody?.required).toBeFalsy();
    expect(paths['/api/auth/refresh'].post.requestBody?.required).toBeFalsy();
  });
});
