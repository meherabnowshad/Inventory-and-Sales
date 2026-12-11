import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SuppliersService } from './suppliers.service';

describe('SuppliersService', () => {
  const createdBy = BigInt(7);
  const supplierId = BigInt(12);
  const supplier = {
    id: supplierId,
    name: 'Acme Supply',
    contactPerson: 'Alex',
    phone: '01712345678',
    email: 'alex@example.local',
    address: 'Dhaka',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  };

  const tx = {
    $queryRaw: vi.fn(),
    supplier: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
  };
  const prisma = {
    $transaction: vi.fn(),
    supplier: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
  };
  let service: SuppliersService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (client: typeof tx) => unknown)(tx)
        : Promise.all(arg as unknown[]),
    );
    prisma.supplier.findUnique.mockResolvedValue(supplier);
    prisma.supplier.findMany.mockResolvedValue([supplier]);
    prisma.supplier.count.mockResolvedValue(1);
    tx.supplier.findUnique.mockResolvedValue({ id: supplierId, name: supplier.name });
    tx.$queryRaw.mockResolvedValue([{ id: supplierId }]);
    tx.supplier.create.mockResolvedValue(supplier);
    tx.supplier.findFirst.mockResolvedValue(null);
    tx.supplier.update.mockResolvedValue(supplier);
    tx.auditLog.create.mockResolvedValue({});
    service = new SuppliersService(prisma as never);
  });

  it('creates a supplier with the creator id and nullable optional fields', async () => {
    const result = await service.create(
      { name: 'Acme Supply', phone: '01712345678' } as never,
      createdBy,
    );

    expect(tx.supplier.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Acme Supply',
          phone: '01712345678',
          contactPerson: null,
          email: null,
          address: null,
          isActive: true,
          createdBy,
        }),
      }),
    );
    expect(result.id).toBe(Number(supplierId));
  });

  it('returns a validation error instead of a server error for database check failures', async () => {
    tx.supplier.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('constraint failed', {
        code: 'P2004',
        clientVersion: '5',
      }),
    );

    await expect(
      service.create({ name: 'Acme Supply', phone: '01712345678' } as never, createdBy),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    '0171234567',
    '017123456789',
    '01712abc678',
    '+8801712345678',
    '02712345678',
    '01712 45678',
  ])('rejects invalid phone %s before writing', async (phone) => {
    await expect(
      service.create({ name: 'Acme Supply', phone } as never, createdBy),
    ).rejects.toThrow(new BadRequestException('Phone must be 11 digits and start with 01'));
    expect(tx.supplier.create).not.toHaveBeenCalled();
  });

  it('rejects invalid update phones before writing', async () => {
    await expect(
      service.update(Number(supplierId), { phone: '+8801712345678' } as never, createdBy),
    ).rejects.toThrow(new BadRequestException('Phone must be 11 digits and start with 01'));
    expect(tx.supplier.update).not.toHaveBeenCalled();
  });

  it.each([
    ['malformed', 'not-an-email'],
    ['too long', `${'a'.repeat(243)}@example.com`],
  ])('rejects a %s email', async (_label, email) => {
    await expect(
      service.create({ name: 'Acme Supply', phone: '01712345678', email } as never, createdBy),
    ).rejects.toThrow(new BadRequestException('Enter a valid email address'));
    expect(tx.supplier.create).not.toHaveBeenCalled();
  });

  it('converts an empty email to null', async () => {
    await service.create(
      { name: 'Acme Supply', phone: '01712345678', email: '  ' } as never,
      createdBy,
    );
    expect(tx.supplier.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ email: null }) }),
    );
  });

  it.each([
    ['', 'Supplier name is required'],
    ['   ', 'Supplier name is required'],
    ['a'.repeat(121), 'Supplier name must be 120 characters or fewer'],
  ])('rejects invalid supplier name', async (name, message) => {
    await expect(
      service.create({ name, phone: '01712345678' } as never, createdBy),
    ).rejects.toThrow(new BadRequestException(message));
    expect(tx.supplier.create).not.toHaveBeenCalled();
  });

  it('warns on a duplicate supplier name and does not create it', async () => {
    const existing = { id: BigInt(18), name: 'Existing Supplier', isActive: true };
    tx.supplier.findFirst.mockResolvedValue(existing);

    await expect(
      service.create({ name: '  eXisting Supplier  ', phone: '01712345678' } as never, createdBy),
    ).rejects.toThrow(
      new ConflictException({
        code: 'SUPPLIER_NAME_EXISTS',
        message:
          'A supplier with this name already exists. Send confirmDuplicate=true to save anyway.',
        existing: { id: 18, name: 'Existing Supplier', isActive: true },
      }),
    );
    expect(tx.supplier.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { name: { equals: 'eXisting Supplier', mode: 'insensitive' } },
      }),
    );
    expect(tx.supplier.create).not.toHaveBeenCalled();
  });

  it('allows creating a duplicate when explicitly confirmed', async () => {
    tx.supplier.findFirst.mockResolvedValue({
      id: BigInt(18),
      name: 'Existing Supplier',
      isActive: true,
    });

    await service.create(
      {
        name: 'Existing Supplier',
        phone: '01712345678',
        confirmDuplicate: true,
      } as never,
      createdBy,
    );

    expect(tx.supplier.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ confirmDuplicate: true }),
      }),
    );
  });

  it('checks a renamed supplier for duplicates and excludes itself', async () => {
    const existing = { id: BigInt(18), name: 'Another Supplier', isActive: true };
    tx.supplier.findFirst.mockResolvedValue(existing);

    await expect(
      service.update(Number(supplierId), { name: 'Another Supplier' } as never, createdBy),
    ).rejects.toThrow(
      new ConflictException({
        code: 'SUPPLIER_NAME_EXISTS',
        message:
          'A supplier with this name already exists. Send confirmDuplicate=true to save anyway.',
        existing: { id: 18, name: 'Another Supplier', isActive: true },
      }),
    );
    expect(tx.supplier.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          name: { equals: 'Another Supplier', mode: 'insensitive' },
          id: { not: supplierId },
        },
        orderBy: { id: 'asc' },
      }),
    );
    expect(tx.supplier.update).not.toHaveBeenCalled();
  });

  it('reports the lowest id when multiple suppliers match an updated name', async () => {
    const matches = [
      { id: BigInt(18), name: 'Another Supplier', isActive: true },
      { id: BigInt(5), name: 'Another Supplier', isActive: false },
    ] as const;
    tx.supplier.findFirst.mockResolvedValue(matches[1]);

    await expect(
      service.update(Number(supplierId), { name: 'Another Supplier' } as never, createdBy),
    ).rejects.toThrow(
      new ConflictException({
        code: 'SUPPLIER_NAME_EXISTS',
        message:
          'A supplier with this name already exists. Send confirmDuplicate=true to save anyway.',
        existing: { id: 5, name: 'Another Supplier', isActive: false },
      }),
    );
    expect(tx.supplier.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { id: 'asc' } }),
    );
  });

  it('does not check for a duplicate when keeping the current name', async () => {
    await service.update(Number(supplierId), { name: supplier.name } as never, createdBy);

    expect(tx.supplier.findFirst).not.toHaveBeenCalled();
    expect(tx.supplier.update).toHaveBeenCalled();
  });

  it('allows a duplicate name update when explicitly confirmed', async () => {
    tx.supplier.findFirst.mockResolvedValue({
      id: BigInt(18),
      name: 'Another Supplier',
      isActive: true,
    });

    await service.update(
      Number(supplierId),
      {
        name: 'Another Supplier',
        confirmDuplicate: true,
      } as never,
      createdBy,
    );

    expect(tx.supplier.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ confirmDuplicate: true }),
      }),
    );
  });

  it('warns when the matching supplier is inactive', async () => {
    const inactive = { id: BigInt(18), name: 'Inactive Supplier', isActive: false };
    tx.supplier.findFirst.mockResolvedValue(inactive);

    await expect(
      service.create({ name: 'Inactive Supplier', phone: '01712345678' } as never, createdBy),
    ).rejects.toThrow(
      new ConflictException({
        code: 'SUPPLIER_NAME_EXISTS',
        message:
          'A supplier with this name already exists. Send confirmDuplicate=true to save anyway.',
        existing: { id: 18, name: 'Inactive Supplier', isActive: false },
      }),
    );
  });

  it('lists with paging, name/id sort, and active or inactive status filters', async () => {
    const active = await service.findAll({ status: 'active', page: 2, size: 5 } as never);
    expect(active).toMatchObject({ page: 2, size: 5, total: 1 });
    expect(prisma.supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isActive: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 5,
        take: 5,
      }),
    );

    await service.findAll({ status: 'inactive' } as never);
    expect(prisma.supplier.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { isActive: false }, skip: 0, take: 20 }),
    );

    await service.findAll({} as never);
    expect(prisma.supplier.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: {}, skip: 0, take: 20 }),
    );
  });

  it('rejects a page whose computed skip is not a safe integer', async () => {
    await expect(
      service.findAll({ page: Number.MAX_SAFE_INTEGER, size: 100 } as never),
    ).rejects.toThrow(new BadRequestException('page must produce a safe integer offset'));
    expect(prisma.supplier.findMany).not.toHaveBeenCalled();
  });

  it('searches supplier names and phones with case-insensitive partial matching', async () => {
    await service.findAll({ q: '  Acme  ' } as never);

    expect(prisma.supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { name: { contains: 'Acme', mode: 'insensitive' } },
            { phone: { contains: 'Acme', mode: 'insensitive' } },
          ],
        },
      }),
    );

    await service.findAll({ q: '4567' } as never);
    expect(prisma.supplier.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { name: { contains: '4567', mode: 'insensitive' } },
            { phone: { contains: '4567', mode: 'insensitive' } },
          ],
        },
      }),
    );
  });

  it('returns an empty result when the search has no matches', async () => {
    prisma.supplier.findMany.mockResolvedValue([]);
    prisma.supplier.count.mockResolvedValue(0);

    await expect(service.findAll({ q: 'unknown supplier' } as never)).resolves.toEqual({
      items: [],
      page: 1,
      size: 20,
      total: 0,
    });
  });

  it('combines search, active status, paging, and stable sorting', async () => {
    await service.findAll({ q: '0171', status: 'active', page: 3, size: 5 } as never);

    expect(prisma.supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isActive: true,
          OR: [
            { name: { contains: '0171', mode: 'insensitive' } },
            { phone: { contains: '0171', mode: 'insensitive' } },
          ],
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: 10,
        take: 5,
      }),
    );
    expect(prisma.supplier.count).toHaveBeenCalledWith({
      where: {
        isActive: true,
        OR: [
          { name: { contains: '0171', mode: 'insensitive' } },
          { phone: { contains: '0171', mode: 'insensitive' } },
        ],
      },
    });
  });

  it('treats percent and underscore in search terms literally', async () => {
    await service.findAll({ q: '%_' } as never);

    expect(prisma.supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { name: { contains: '\\%\\_', mode: 'insensitive' } },
            { phone: { contains: '\\%\\_', mode: 'insensitive' } },
          ],
        },
      }),
    );
  });

  it('omits search when q is empty after trimming', async () => {
    await service.findAll({ q: '   ' } as never);

    expect(prisma.supplier.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
  });

  it('returns 404 when a supplier does not exist', async () => {
    prisma.supplier.findUnique.mockResolvedValue(null);
    await expect(service.findOne(Number(supplierId))).rejects.toThrow(
      new NotFoundException(`Supplier ${supplierId} not found`),
    );
  });

  it('updates supplier fields transactionally', async () => {
    const result = await service.update(
      Number(supplierId),
      {
        name: 'Updated Supply',
      } as never,
      createdBy,
    );

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(tx.supplier.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: supplierId },
        data: expect.objectContaining({ name: 'Updated Supply' }),
      }),
    );
    expect(result.id).toBe(Number(supplierId));
  });

  it.each([
    ['deactivate', false],
    ['reactivate', true],
  ] as const)('%s supplier', async (_action, next) => {
    tx.supplier.update.mockResolvedValue({ ...supplier, isActive: next });
    const result = await service.update(Number(supplierId), { isActive: next } as never, createdBy);

    expect(result.isActive).toBe(next);
    expect(tx.supplier.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ isActive: next }) }),
    );
  });

  it('rejects an update with no fields', async () => {
    await expect(service.update(Number(supplierId), {} as never, createdBy)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // FR-AUD-01 (IMS-15.1): saving a duplicate supplier name after the warning is audited
  describe('duplicate-name confirmation audit', () => {
    const matched = { id: BigInt(18), name: 'Acme Supply', isActive: false };

    it('writes one audit row in the same transaction when a confirmed create matches a duplicate', async () => {
      tx.supplier.findFirst.mockResolvedValue(matched);

      await service.create(
        {
          name: ' acme supply ',
          phone: '01712345678',
          email: 'alex@example.local',
          confirmDuplicate: true,
        } as never,
        createdBy,
      );

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: {
          entity: 'suppliers',
          entityId: supplierId,
          action: 'DUPLICATE_NAME_CONFIRMED',
          userId: createdBy,
          beforeJson: Prisma.DbNull,
          afterJson: {
            name: 'acme supply',
            matched_supplier_id: 18,
            matched_supplier_name: 'Acme Supply',
          },
        },
      });
    });

    it('never puts phone, email or address into the audit row', async () => {
      tx.supplier.findFirst.mockResolvedValue(matched);
      await service.create(
        {
          name: 'Acme Supply',
          phone: '01712345678',
          email: 'alex@example.local',
          address: 'Dhaka',
          confirmDuplicate: true,
        } as never,
        createdBy,
      );

      const row = JSON.stringify(tx.auditLog.create.mock.calls[0][0].data.afterJson);
      expect(row).not.toContain('01712345678');
      expect(row).not.toContain('alex@example.local');
      expect(row).not.toContain('Dhaka');
    });

    it('writes no row when confirmDuplicate is sent but no duplicate exists', async () => {
      await service.create(
        { name: 'Unique Supply', phone: '01712345678', confirmDuplicate: true } as never,
        createdBy,
      );
      expect(tx.supplier.create).toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
    });

    it('writes no row for a normal create, or for a refused (409) duplicate', async () => {
      await service.create({ name: 'Unique Supply', phone: '01712345678' } as never, createdBy);

      tx.supplier.findFirst.mockResolvedValue(matched);
      await expect(
        service.create({ name: 'Acme Supply', phone: '01712345678' } as never, createdBy),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(tx.auditLog.create).not.toHaveBeenCalled();
    });

    it('fails the create when the audit insert fails (no silent success)', async () => {
      tx.supplier.findFirst.mockResolvedValue(matched);
      tx.auditLog.create.mockRejectedValue(new Error('audit insert failed'));

      await expect(
        service.create(
          { name: 'Acme Supply', phone: '01712345678', confirmDuplicate: true } as never,
          createdBy,
        ),
      ).rejects.toThrow('audit insert failed');
    });

    it('writes a row with the previous name when a confirmed rename matches another supplier', async () => {
      const updatedBy = BigInt(9);
      tx.supplier.findUnique.mockResolvedValue({ id: supplierId, name: 'Old Name' });
      tx.supplier.findFirst.mockResolvedValue(matched);
      tx.supplier.update.mockResolvedValue({ ...supplier, name: 'ACME SUPPLY' });

      await service.update(
        Number(supplierId),
        { name: 'ACME SUPPLY', confirmDuplicate: true } as never,
        updatedBy,
      );

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1); // row lock before reading the old name
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: {
          entity: 'suppliers',
          entityId: supplierId,
          action: 'DUPLICATE_NAME_CONFIRMED',
          userId: updatedBy,
          beforeJson: { name: 'Old Name' },
          afterJson: {
            name: 'ACME SUPPLY',
            matched_supplier_id: 18,
            matched_supplier_name: 'Acme Supply',
          },
        },
      });
    });

    it('writes no row for a rename without a duplicate, an unchanged name, or other field edits', async () => {
      await service.update(
        Number(supplierId),
        { name: 'Brand New Name', confirmDuplicate: true } as never,
        createdBy,
      );
      await service.update(
        Number(supplierId),
        { name: supplier.name, confirmDuplicate: true } as never,
        createdBy,
      );
      await service.update(
        Number(supplierId),
        { phone: '01811111111', email: 'new@example.local', isActive: false } as never,
        createdBy,
      );

      expect(tx.auditLog.create).not.toHaveBeenCalled();
    });

    it('writes no row and does not update when a rename duplicate is not confirmed', async () => {
      tx.supplier.findFirst.mockResolvedValue(matched);
      await expect(
        service.update(Number(supplierId), { name: 'Acme Supply 2' } as never, createdBy),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.supplier.update).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
    });
  });
});
