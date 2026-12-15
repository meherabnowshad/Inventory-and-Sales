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

  it('searches name or phone, filters by status and escapes wildcards', async () => {
    prisma.customer.findMany.mockResolvedValue([row]);
    prisma.customer.count.mockResolvedValue(1);

    const result = await service.findAll({ q: '%_', status: 'active', page: 2, size: 10 });

    expect(prisma.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isActive: true,
          OR: [
            { name: { contains: '\\%\\_', mode: 'insensitive' } },
            { phone: { contains: '\\%\\_' } },
          ],
        },
        skip: 10,
        take: 10,
      }),
    );
    expect(result).toMatchObject({ page: 2, size: 10, total: 1 });
  });
});
