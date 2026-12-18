import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CustomersService } from './customers.service';

describe('CustomersService (IMS-16)', () => {
  const row = {
    id: BigInt(12),
    name: 'Rahim',
    phone: '01711000001',
    email: null,
    address: 'Mirpur, Dhaka',
    isWalkIn: false,
    isActive: true,
    createdAt: new Date('2026-12-14T00:00:00Z'),
    updatedAt: new Date('2026-12-14T00:00:00Z'),
  };
  // Fake database: each test says what it returns
  const prisma = {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    customer: {
      create: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
  };
  let service: CustomersService;

  // Returns the row for a lookup by id, and nothing for a lookup by phone
  const findById = (found: unknown) =>
    prisma.customer.findUnique.mockImplementation(({ where }) =>
      Promise.resolve(where.id !== undefined ? found : null),
    );

  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries));
    service = new CustomersService(prisma as never);
  });

  it('creates a customer with empty email and address saved as null', async () => {
    prisma.customer.findUnique.mockResolvedValue(null);
    prisma.customer.create.mockResolvedValue(row);

    const result = await service.create({ name: 'Rahim', phone: '01711000001' }, BigInt(7));

    expect(prisma.customer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          name: 'Rahim',
          phone: '01711000001',
          email: null,
          address: null,
          createdBy: BigInt(7),
        },
      }),
    );
    expect(result).toMatchObject({ id: 12, name: 'Rahim', isWalkIn: false, isActive: true });
  });

  it('refuses a phone used by an inactive customer and says to reactivate', async () => {
    prisma.customer.findUnique.mockResolvedValue({ id: BigInt(3), name: 'Old', isActive: false });

    const error = await service
      .create({ name: 'New', phone: '01711000001' }, BigInt(7))
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'PHONE_TAKEN',
      message: expect.stringContaining('Reactivate'),
      existing: { id: 3, name: 'Old', isActive: false },
    });
    expect(prisma.customer.create).not.toHaveBeenCalled();
  });

  it('answers 409 when two saves of the same phone happen at once', async () => {
    prisma.customer.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ id: BigInt(3), name: 'First', isActive: true });
    prisma.customer.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: '5' }),
    );

    await expect(
      service.create({ name: 'Second', phone: '01711000001' }, BigInt(7)),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses any change to the walk-in customer and writes nothing', async () => {
    findById({ ...row, isWalkIn: true, phone: null });

    await expect(service.update(12, { isActive: false })).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(prisma.customer.update).not.toHaveBeenCalled();
  });

  it('lets a customer keep their own phone on edit', async () => {
    prisma.customer.findUnique.mockResolvedValue(row);
    prisma.customer.update.mockResolvedValue(row);

    await expect(service.update(12, { phone: row.phone })).resolves.toMatchObject({ id: 12 });
  });

  it('refuses an empty change', async () => {
    await expect(service.update(12, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers 404 for a customer that does not exist', async () => {
    prisma.customer.findUnique.mockResolvedValue(null);

    await expect(service.findOne(999)).rejects.toBeInstanceOf(NotFoundException);
  });

  // The list asks the database for the ordered ids first (raw SQL), then loads those rows
  const sqlOf = (call: number) => prisma.$queryRaw.mock.calls[call][0] as Prisma.Sql;
  const listReturns = (ids: number[], total: number) => {
    prisma.$queryRaw
      .mockResolvedValueOnce(ids.map((id) => ({ id: BigInt(id) })))
      .mockResolvedValueOnce([{ total }]);
    prisma.customer.findMany.mockResolvedValue(ids.map((id) => ({ ...row, id: BigInt(id) })));
  };

  it('searches name or phone, filters by status, escapes wildcards and pages with limit then offset', async () => {
    listReturns([12], 1);

    const result = await service.findAll({
      q: '%_',
      status: 'active',
      sort: 'name',
      page: 3,
      size: 7,
    });

    const like = '%\\%\\_%';
    const idsQuery = sqlOf(0);
    expect(idsQuery.sql).toContain('is_active =');
    expect(idsQuery.sql).toContain('ILIKE');
    expect(idsQuery.sql.indexOf('LIMIT')).toBeLessThan(idsQuery.sql.indexOf('OFFSET'));
    // filter values, then limit (size 7), then offset ((3 - 1) * 7 = 14)
    expect(idsQuery.values).toEqual([true, like, like, 7, 14]);
    // The count uses the same filter and no paging
    const countQuery = sqlOf(1);
    expect(countQuery.sql).toContain('COUNT(*)');
    expect(countQuery.sql).toContain('is_active =');
    expect(countQuery.sql).toContain('ILIKE');
    expect(countQuery.sql).not.toContain('LIMIT');
    expect(countQuery.values).toEqual([true, like, like]);
    expect(result).toMatchObject({ page: 3, size: 7, total: 1 });
  });

  it('filters inactive customers and adds no filter for all', async () => {
    listReturns([12], 1);
    await service.findAll({ status: 'inactive', sort: 'name', page: 1, size: 20 });
    expect(sqlOf(0).sql).toContain('is_active =');
    expect(sqlOf(0).values).toEqual([false, 20, 0]);
    expect(sqlOf(1).values).toEqual([false]);

    prisma.$queryRaw.mockReset();
    listReturns([12], 1);
    await service.findAll({ status: 'all', sort: 'name', page: 1, size: 20 });
    expect(sqlOf(0).sql).not.toContain('is_active');
    expect(sqlOf(1).sql).not.toContain('WHERE');
  });

  it('loads no rows and answers an empty page when the database finds no ids', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 3 }]);

    const result = await service.findAll({ status: 'all', sort: 'name', page: 9, size: 20 });

    expect(prisma.customer.findMany).not.toHaveBeenCalled();
    expect(result).toEqual({ items: [], page: 9, size: 20, total: 3 });
  });

  it('sorts A-Z ignoring capital and small letters, then by id, walk-in first', async () => {
    listReturns([12], 1);

    await service.findAll({ status: 'all', sort: 'name', page: 1, size: 20 });

    const orderBy = sqlOf(0).sql.split('ORDER BY')[1];
    expect(orderBy.replace(/\s+/g, ' ').trim()).toMatch(
      /^is_walk_in DESC, LOWER\(name\) ASC, id ASC/,
    );
  });

  it('sorts newest first when asked, walk-in still first', async () => {
    listReturns([12], 1);

    await service.findAll({ status: 'all', page: 1, size: 20, sort: 'newest' });

    const orderBy = sqlOf(0).sql.split('ORDER BY')[1];
    expect(orderBy.replace(/\s+/g, ' ').trim()).toMatch(
      /^is_walk_in DESC, created_at DESC, id DESC/,
    );
  });

  it('returns the rows in the order the database gave the ids', async () => {
    prisma.$queryRaw
      .mockResolvedValueOnce([{ id: BigInt(3) }, { id: BigInt(1) }, { id: BigInt(2) }])
      .mockResolvedValueOnce([{ total: 3 }]);
    prisma.customer.findMany.mockResolvedValue([1, 2, 3].map((id) => ({ ...row, id: BigInt(id) })));

    const result = await service.findAll({ status: 'all', sort: 'name', page: 1, size: 20 });

    expect(result.items.map((item) => item.id)).toEqual([3, 1, 2]);
  });
});
