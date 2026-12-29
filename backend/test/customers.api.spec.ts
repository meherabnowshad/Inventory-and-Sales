import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Customers API (IMS-16 | FR-CUS-01 to 03)', () => {
  let app: INestApplication;
  const tokens: Record<string, string> = {};
  const PREFIX = 'QA-API-Cust';
  // New phone numbers on every run, so old test rows cannot clash
  const stamp = String(Date.now()).slice(-7);
  const phone = `019${stamp}1`;
  const otherPhone = `019${stamp}2`;
  let customerId: number;

  // Sends a request as one of the seeded users
  const as = (user: string) => ({
    get: (url: string) =>
      request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${tokens[user]}`),
    post: (url: string) =>
      request(app.getHttpServer()).post(url).set('Authorization', `Bearer ${tokens[user]}`),
    patch: (url: string) =>
      request(app.getHttpServer()).patch(url).set('Authorization', `Bearer ${tokens[user]}`),
  });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    for (const user of ['sadia', 'rafi', 'mitu']) {
      const res = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ usernameOrEmail: user, password: 'Smart@1234' });
      tokens[user] = res.body.accessToken;
      expect(tokens[user]).toBeTruthy();
    }
  });

  // Removes the rows this file created
  afterAll(async () => {
    if (app) {
      await app.get(PrismaService).customer.deleteMany({ where: { name: { startsWith: PREFIX } } });
      await app.close();
    }
  });

  it('answers 401 without a token and 403 for Store Staff on every route', async () => {
    await request(app.getHttpServer()).get('/api/customers').expect(401);
    await as('mitu').get('/api/customers').expect(403);
    await as('mitu').get('/api/customers/1').expect(403);
    await as('mitu').post('/api/customers').send({ name: PREFIX, phone }).expect(403);
    await as('mitu').patch('/api/customers/1').send({ name: PREFIX }).expect(403);
  });

  it('lets Sales Staff create a customer and ignores isWalkIn from the client', async () => {
    const res = await as('rafi')
      .post('/api/customers')
      .send({ name: `  ${PREFIX} One  `, phone, email: '', isWalkIn: true, isActive: false })
      .expect(201);

    expect(res.body).toMatchObject({
      name: `${PREFIX} One`,
      phone,
      email: null,
      address: null,
      isWalkIn: false,
      isActive: true,
    });
    customerId = res.body.id;
  });

  it('answers 400 naming the field for bad input', async () => {
    const res = await as('sadia')
      .post('/api/customers')
      .send({ name: PREFIX, phone: '123', email: 'x' })
      .expect(400);

    expect(res.body.message).toEqual(
      expect.arrayContaining([
        'Phone must be 11 digits and start with 01',
        'Enter a valid email address',
      ]),
    );
  });

  it('answers 400, not 500, for text the database cannot hold', async () => {
    const nul = String.fromCharCode(0);
    for (const body of [
      { name: `${PREFIX}${nul}`, phone },
      { name: PREFIX, phone, address: nul },
      { name: '\u2714\uFE0F'.repeat(61), phone },
    ]) {
      await as('sadia').post('/api/customers').send(body).expect(400);
    }
    await as('sadia').get('/api/customers?q=%00').expect(400);
  });

  it('views and finds the customer by name and by phone', async () => {
    await as('sadia').get(`/api/customers/${customerId}`).expect(200);
    for (const q of [`${PREFIX} one`, phone.slice(3)]) {
      const res = await as('sadia')
        .get(`/api/customers?q=${encodeURIComponent(q)}`)
        .expect(200);
      expect(res.body.items.map((item: { id: number }) => item.id)).toContain(customerId);
    }
  });

  it.each(['1.0', '1e0', '1e1', '1.5', '+1', '0', 'abc'])(
    'rejects non-whole customer id "%s" for GET and PATCH',
    async (id) => {
      const response = await as('sadia').get(`/api/customers/${id}`);

      expect(response.status).toBe(400);
      expect(response.body.message).toMatch(/id.*whole number/i);

      const patch = await as('sadia').patch(`/api/customers/${id}`).send({ name: 'Invalid ID' });
      expect(patch.status).toBe(400);
      expect(patch.body.message).toMatch(/id.*whole number/i);
    },
  );

  it('accepts the digit-only id of the existing customer fixture', async () => {
    const response = await as('sadia').get(`/api/customers/${customerId}`);
    expect(response.status).toBe(200);
    expect(response.body.id).toBe(customerId);
  });

  it('refuses a duplicate phone, then offers reactivation once inactive', async () => {
    await as('sadia')
      .post('/api/customers')
      .send({ name: `${PREFIX} Two`, phone })
      .expect(409);

    await as('rafi').patch(`/api/customers/${customerId}`).send({ isActive: false }).expect(200);
    const inactive = await as('rafi').get(`/api/customers?status=inactive&q=${phone}`).expect(200);
    expect(inactive.body.total).toBe(1);

    const res = await as('rafi')
      .post('/api/customers')
      .send({ name: `${PREFIX} Two`, phone })
      .expect(409);
    expect(res.body).toMatchObject({
      code: 'PHONE_TAKEN',
      existing: { id: customerId, isActive: false },
    });

    const back = await as('rafi')
      .patch(`/api/customers/${customerId}`)
      .send({ isActive: true })
      .expect(200);
    expect(back.body.isActive).toBe(true);
  });

  it('updates fields and refuses another customer phone', async () => {
    await as('sadia')
      .post('/api/customers')
      .send({ name: `${PREFIX} Three`, phone: otherPhone })
      .expect(201);

    const res = await as('sadia')
      .patch(`/api/customers/${customerId}`)
      .send({ address: 'Dhaka', phone })
      .expect(200);
    expect(res.body).toMatchObject({ address: 'Dhaka', phone });

    await as('sadia').patch(`/api/customers/${customerId}`).send({ phone: otherPhone }).expect(409);
  });

  it('lists the walk-in customer and refuses to change it', async () => {
    const res = await as('rafi').get('/api/customers?q=Walk-in').expect(200);
    const walkIn = res.body.items.find((item: { isWalkIn: boolean }) => item.isWalkIn);
    expect(walkIn).toMatchObject({ phone: null, isActive: true });

    for (const body of [{ name: `${PREFIX} X` }, { isActive: false }, { isActive: true }]) {
      const refused = await as('sadia').patch(`/api/customers/${walkIn.id}`).send(body).expect(422);
      expect(refused.body.code).toBe('WALK_IN_LOCKED');
    }
  });

  // Names where case-blind order (alpha, Bravo, Charlie) differs from plain byte order (Bravo, Charlie, alpha)
  describe('list order (IMS-17 sort bug)', () => {
    const names = [`${PREFIX} sort Charlie`, `${PREFIX} sort alpha`, `${PREFIX} sort Bravo`];
    const list = async (query: string) =>
      (await as('sadia').get(`/api/customers?${query}`).expect(200)).body;
    const namesOf = (body: { items: { name: string }[] }) => body.items.map((item) => item.name);
    const q = `q=${encodeURIComponent(`${PREFIX} sort`)}`;

    beforeAll(async () => {
      for (const [index, name] of names.entries()) {
        await as('sadia')
          .post('/api/customers')
          .send({ name, phone: `018${stamp}${index + 1}` })
          .expect(201);
      }
    });

    it('sorts A-Z ignoring capital and small letters by default', async () => {
      const expected = [names[1], names[2], names[0]];
      expect(namesOf(await list(q))).toEqual(expected);
      expect(namesOf(await list(`${q}&sort=name`))).toEqual(expected);
    });

    it('sorts newest first on request', async () => {
      expect(namesOf(await list(`${q}&sort=newest`))).toEqual([names[2], names[1], names[0]]);
    });

    it('keeps the walk-in first in both orders and only on page 1', async () => {
      for (const sort of ['name', 'newest']) {
        const first = await list(`sort=${sort}&page=1&size=1`);
        expect(first.items[0]).toMatchObject({ isWalkIn: true });
        const second = await list(`sort=${sort}&page=2&size=1`);
        expect(second.items.some((item: { isWalkIn: boolean }) => item.isWalkIn)).toBe(false);
      }
      // A search that does not match the walk-in hides it
      expect((await list(q)).items.some((item: { isWalkIn: boolean }) => item.isWalkIn)).toBe(
        false,
      );
    });

    it('pages without overlap or gaps and keeps the real total past the last page', async () => {
      for (const sort of ['name', 'newest']) {
        const full = namesOf(await list(`${q}&sort=${sort}`));
        const page1 = await list(`${q}&sort=${sort}&page=1&size=2`);
        const page2 = await list(`${q}&sort=${sort}&page=2&size=2`);
        expect([...namesOf(page1), ...namesOf(page2)]).toEqual(full);
        expect(page1.total).toBe(3);
        const beyond = await list(`${q}&sort=${sort}&page=9999&size=2`);
        expect(beyond).toMatchObject({ items: [], total: 3 });
      }
    });

    it('combines with the status filter', async () => {
      const target = (await list(`${q}&sort=name`)).items.find(
        (item: { name: string }) => item.name === names[1],
      );
      await as('sadia').patch(`/api/customers/${target.id}`).send({ isActive: false }).expect(200);

      const inactive = await list(`${q}&status=inactive&sort=name`);
      expect(namesOf(inactive)).toEqual([names[1]]);
      expect(inactive.total).toBe(1);
      expect(namesOf(await list(`${q}&status=active&sort=newest`))).toEqual([names[2], names[0]]);
      // The walk-in is always active, so it never shows in the inactive list
      const allInactive = await list('status=inactive&sort=name&size=100');
      expect(allInactive.items.some((item: { isWalkIn: boolean }) => item.isWalkIn)).toBe(false);
    });

    it('searches percent and underscore as plain characters and combines search with sort', async () => {
      const odd = `${PREFIX} 50%_off`;
      await as('sadia')
        .post('/api/customers')
        .send({ name: odd, phone: `018${stamp}4` })
        .expect(201);

      expect(namesOf(await list(`q=${encodeURIComponent('50%_off')}&sort=newest`))).toEqual([odd]);
      expect(namesOf(await list(`q=${encodeURIComponent(`${PREFIX} 50%`)}`))).toEqual([odd]);
      // As wildcards these would match the 50%_off row; as plain characters they match nothing
      expect((await list(`q=${encodeURIComponent('5_%f')}`)).total).toBe(0);
    });

    it('answers 400 for a sort value that is not allowed', async () => {
      for (const value of ['oldest', 'NAME', '', 'name;DROP TABLE customers']) {
        await as('sadia')
          .get(`/api/customers?sort=${encodeURIComponent(value)}`)
          .expect(400);
      }
      await as('sadia').get('/api/customers?sort=name&sort=newest').expect(400);
    });
  });

  it('answers 400 for a bad id or page and 404 for a missing customer', async () => {
    await as('sadia').get('/api/customers/abc').expect(400);
    await as('sadia').get('/api/customers/99999999999999999999').expect(400);
    await as('sadia').get('/api/customers?page=99999999999999999999').expect(400);
    await as('sadia').get('/api/customers/999999999').expect(404);
    await as('sadia').patch(`/api/customers/${customerId}`).send({}).expect(400);
  });
});
