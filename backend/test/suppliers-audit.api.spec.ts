import 'reflect-metadata';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { SuppliersService } from '../src/suppliers/suppliers.service';

// FR-AUD-01 (IMS-15.1): saving a duplicate supplier name after the warning writes one audit row,
// against the real test database. The service logic is unit tested in
// src/suppliers/suppliers.service.spec.ts. audit_log is append-only (a trigger refuses delete), so
// the audit rows stay; each test finds its rows by the id of the supplier it created
describe('Supplier duplicate-name audit (FR-AUD-01, IMS-15.1)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let storeStaffToken: string;
  const run = Date.now();
  let counter = 0;
  const tag = `T151-${run}`;
  const nextName = (label: string) => `${tag}-${++counter}-${label}`;
  const nextPhone = () => `01${String((run + ++counter) % 1_000_000_000).padStart(9, '0')}`;

  const http = () => request(app.getHttpServer());
  const login = async (username: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ usernameOrEmail: username, password: 'Smart@1234' });
    return (res.body.accessToken || res.body.token) as string;
  };
  const createSupplier = (token: string, body: Record<string, unknown>) =>
    http()
      .post('/api/suppliers')
      .set('Authorization', `Bearer ${token}`)
      .send({ phone: nextPhone(), ...body });
  const renameSupplier = (token: string, id: number, body: Record<string, unknown>) =>
    http().patch(`/api/suppliers/${id}`).set('Authorization', `Bearer ${token}`).send(body);
  const auditRows = (supplierId: number) =>
    prisma.auditLog.findMany({
      where: { entity: 'suppliers', entityId: BigInt(supplierId) },
      orderBy: { id: 'asc' },
    });
  const userIdOf = async (username: string) =>
    (await prisma.user.findFirstOrThrow({ where: { username } })).id;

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
    storeStaffToken = await login('mitu');
  });

  afterAll(async () => {
    if (app) {
      await prisma.supplier.deleteMany({ where: { name: { startsWith: tag } } });
      await app.close();
    }
  });

  it('confirmed duplicate create: 409 first, then 201 with one row (user, before null, matched supplier)', async () => {
    const original = await createSupplier(adminToken, { name: nextName('Karim Traders') });
    expect(original.status).toBe(201);
    expect(await auditRows(original.body.id)).toHaveLength(0); // a normal create is not audited

    const duplicateName = original.body.name.toUpperCase();
    const warned = await createSupplier(adminToken, { name: duplicateName });
    expect(warned.status).toBe(409);
    expect(warned.body.code).toBe('SUPPLIER_NAME_EXISTS');

    const before = Date.now();
    const confirmed = await createSupplier(adminToken, {
      name: duplicateName,
      email: 'karim@example.local',
      confirmDuplicate: true,
    });
    expect(confirmed.status).toBe(201);
    // the response shape does not change: no audit data is sent back
    expect(Object.keys(confirmed.body).sort()).toEqual(Object.keys(original.body).sort());

    const rows = await auditRows(confirmed.body.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      entity: 'suppliers',
      action: 'DUPLICATE_NAME_CONFIRMED',
      userId: await userIdOf('sadia'),
      beforeJson: null,
      afterJson: {
        name: duplicateName,
        matched_supplier_id: original.body.id,
        matched_supplier_name: original.body.name,
      },
    });
    expect(JSON.stringify(rows[0].afterJson)).not.toContain('karim@example.local');
    expect(rows[0].createdAt.getTime()).toBeGreaterThanOrEqual(before - 60_000);
  });

  it('confirmed rename onto an existing name writes one row with the previous name', async () => {
    const target = await createSupplier(adminToken, { name: nextName('Rahim Store') });
    const renamed = await createSupplier(adminToken, { name: nextName('Old Name') });
    const oldName = renamed.body.name;

    const warned = await renameSupplier(adminToken, renamed.body.id, { name: target.body.name });
    expect(warned.status).toBe(409);
    expect(await auditRows(renamed.body.id)).toHaveLength(0);

    const confirmed = await renameSupplier(adminToken, renamed.body.id, {
      name: target.body.name,
      confirmDuplicate: true,
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.name).toBe(target.body.name);

    const rows = await auditRows(renamed.body.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'DUPLICATE_NAME_CONFIRMED',
      beforeJson: { name: oldName },
      afterJson: {
        name: target.body.name,
        matched_supplier_id: target.body.id,
        matched_supplier_name: target.body.name,
      },
    });
  });

  it('writes no row for confirm without a duplicate, an unchanged name, or phone/email/status edits', async () => {
    const created = await createSupplier(adminToken, {
      name: nextName('Unique Supplier'),
      confirmDuplicate: true,
    });
    expect(created.status).toBe(201);
    const id = created.body.id;

    expect(
      (await renameSupplier(adminToken, id, { name: created.body.name, confirmDuplicate: true }))
        .status,
    ).toBe(200);
    expect(
      (await renameSupplier(adminToken, id, { phone: nextPhone(), email: 'x@example.local' }))
        .status,
    ).toBe(200);
    expect((await renameSupplier(adminToken, id, { isActive: false })).status).toBe(200);

    expect(await auditRows(id)).toHaveLength(0);
  });

  it('records the logged-in Store Staff user, not a user id sent in the body', async () => {
    const original = await createSupplier(adminToken, { name: nextName('Mitu Check') });
    const confirmed = await createSupplier(storeStaffToken, {
      name: original.body.name,
      confirmDuplicate: true,
      // spoof attempts: unknown fields are stripped by the ValidationPipe whitelist
      userId: Number(await userIdOf('sadia')),
      createdBy: Number(await userIdOf('sadia')),
    });
    expect(confirmed.status).toBe(201);

    const rows = await auditRows(confirmed.body.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(await userIdOf('mitu'));
  });

  it('rolls back the rename when the audit insert fails (real database transaction)', async () => {
    const target = await createSupplier(adminToken, { name: nextName('Rollback Target') });
    const renamed = await createSupplier(adminToken, { name: nextName('Rollback Me') });
    const service = app.get(SuppliersService, { strict: false });

    // a user id that does not exist: the audit insert breaks the audit_log -> users foreign key
    await expect(
      service.update(
        renamed.body.id,
        { name: target.body.name, confirmDuplicate: true },
        999_999_999n,
      ),
    ).rejects.toBeDefined();

    const stored = await prisma.supplier.findUnique({ where: { id: BigInt(renamed.body.id) } });
    expect(stored!.name).toBe(renamed.body.name); // the rename was undone
    expect(await auditRows(renamed.body.id)).toHaveLength(0);
  });

  it('two confirmed renames at the same moment: each "before" is the real previous name', async () => {
    // Without the row lock both requests can read the same old name and log it as "before"
    for (let i = 0; i < 4; i++) {
      const first = await createSupplier(adminToken, { name: nextName('Race A') });
      const second = await createSupplier(adminToken, { name: nextName('Race B') });
      const renamed = await createSupplier(adminToken, { name: nextName('Race Start') });
      const startName = renamed.body.name;

      const [a, b] = await Promise.all([
        renameSupplier(adminToken, renamed.body.id, {
          name: first.body.name,
          confirmDuplicate: true,
        }),
        renameSupplier(adminToken, renamed.body.id, {
          name: second.body.name,
          confirmDuplicate: true,
        }),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);

      const rows = await auditRows(renamed.body.id);
      expect(rows).toHaveLength(2);
      const nameOf = (json: unknown) => (json as { name: string }).name;
      expect(nameOf(rows[0].beforeJson)).toBe(startName);
      expect(nameOf(rows[1].beforeJson)).toBe(nameOf(rows[0].afterJson)); // the chain
      const stored = await prisma.supplier.findUnique({ where: { id: BigInt(renamed.body.id) } });
      expect(stored!.name).toBe(nameOf(rows[1].afterJson));
    }
  });
});
