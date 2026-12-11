import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isEmail } from 'class-validator';
import { writeAudit } from '../audit/write-audit';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSupplierDto } from './dto/create-supplier.dto';
import { ListSuppliersQueryDto } from './dto/list-suppliers-query.dto';
import { UpdateSupplierDto } from './dto/update-supplier.dto';
import { mapSupplierToResponse } from './supplier.mapper';

const SUPPLIER_SELECT = {
  id: true,
  name: true,
  contactPerson: true,
  phone: true,
  email: true,
  address: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as Prisma.SupplierSelect;

type DuplicateMatch = { id: bigint; name: string; isActive: boolean };

@Injectable()
export class SuppliersService {
  constructor(private readonly prisma: PrismaService) {}

  private validateName(name: unknown): string {
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw new BadRequestException('Supplier name is required');
    }
    const trimmed = name.trim();
    if (trimmed.length > 120) {
      throw new BadRequestException('Supplier name must be 120 characters or fewer');
    }
    return trimmed;
  }

  private validatePhone(phone: unknown): string {
    const trimmed = typeof phone === 'string' ? phone.trim() : '';
    if (!/^01[0-9]{9}$/.test(trimmed)) {
      throw new BadRequestException('Phone must be 11 digits and start with 01');
    }
    return trimmed;
  }

  private validateEmail(email: unknown): string | null {
    if (email === undefined || email === null) {
      return null;
    }
    if (typeof email !== 'string') {
      throw new BadRequestException('Enter a valid email address');
    }
    const trimmed = email.trim();
    if (trimmed === '') {
      return null;
    }
    if (trimmed.length > 254 || !isEmail(trimmed)) {
      throw new BadRequestException('Enter a valid email address');
    }
    return trimmed;
  }

  // Case-insensitive name match; the lowest id wins when several suppliers match.
  // excludeId leaves out the supplier being renamed
  private findDuplicate(
    tx: Prisma.TransactionClient,
    name: string,
    excludeId?: bigint,
  ): Promise<DuplicateMatch | null> {
    return tx.supplier.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId === undefined ? {} : { id: { not: excludeId } }),
      },
      select: { id: true, name: true, isActive: true },
      orderBy: { id: 'asc' },
    });
  }

  // FR-AUD-01 (IMS-15.1): the user saw the duplicate-name warning and chose to save anyway.
  // Only names and ids go into the row, never phone, email or address. userId comes from the
  // login token (controller), never from the request body
  private auditDuplicateConfirmed(
    tx: Prisma.TransactionClient,
    entry: {
      supplierId: bigint;
      userId: bigint;
      previousName: string | null;
      name: string;
      matched: DuplicateMatch;
    },
  ) {
    return writeAudit(tx, {
      entity: 'suppliers',
      entityId: entry.supplierId,
      action: 'DUPLICATE_NAME_CONFIRMED',
      userId: entry.userId,
      before: entry.previousName === null ? null : { name: entry.previousName },
      after: {
        name: entry.name,
        matched_supplier_id: Number(entry.matched.id),
        matched_supplier_name: entry.matched.name,
      },
    });
  }

  private duplicateName(existing: DuplicateMatch) {
    return new ConflictException({
      code: 'SUPPLIER_NAME_EXISTS',
      message:
        'A supplier with this name already exists. Send confirmDuplicate=true to save anyway.',
      existing: {
        id: Number(existing.id),
        name: existing.name,
        isActive: existing.isActive,
      },
    });
  }

  private rethrowConstraint(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2004') {
      throw new BadRequestException('Supplier data violates a database constraint');
    }
    throw e;
  }

  async create(dto: CreateSupplierDto, createdBy: bigint) {
    const name = this.validateName(dto.name);
    const phone = this.validatePhone(dto.phone);
    const email = this.validateEmail(dto.email);

    try {
      // One transaction: if the audit insert fails, the new supplier is rolled back too
      return await this.prisma.$transaction(async (tx) => {
        // Always looked up, also when confirmDuplicate is sent: the audit row is written only
        // when a duplicate really exists, not just because the flag was sent
        const existing = await this.findDuplicate(tx, name);
        if (existing && dto.confirmDuplicate !== true) {
          throw this.duplicateName(existing);
        }

        const supplier = await tx.supplier.create({
          data: {
            name,
            contactPerson: dto.contactPerson ?? null,
            phone,
            email,
            address: dto.address ?? null,
            isActive: true,
            createdBy,
          },
          select: SUPPLIER_SELECT,
        });

        if (existing) {
          await this.auditDuplicateConfirmed(tx, {
            supplierId: supplier.id,
            userId: createdBy,
            previousName: null,
            name,
            matched: existing,
          });
        }
        return mapSupplierToResponse(supplier);
      });
    } catch (e) {
      this.rethrowConstraint(e);
    }
  }

  async findAll(query: ListSuppliersQueryDto) {
    const page = query.page ?? 1;
    const size = query.size ?? 20;
    const skip = (page - 1) * size;
    if (!Number.isSafeInteger(skip) || skip < 0) {
      throw new BadRequestException('page must produce a safe integer offset');
    }
    const q = query.q?.trim();
    const searchTerm = q?.replace(/[\\%_]/g, (character) => `\\${character}`);
    const where: Prisma.SupplierWhereInput = {
      ...(query.status === 'active'
        ? { isActive: true }
        : query.status === 'inactive'
          ? { isActive: false }
          : {}),
      ...(searchTerm
        ? {
            OR: [
              { name: { contains: searchTerm, mode: 'insensitive' as const } },
              { phone: { contains: searchTerm, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.supplier.findMany({
        where,
        select: SUPPLIER_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip,
        take: size,
      }),
      this.prisma.supplier.count({ where }),
    ]);

    return {
      items: items.map(mapSupplierToResponse),
      page,
      size,
      total,
    };
  }

  async findOne(id: number) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: BigInt(id) },
      select: SUPPLIER_SELECT,
    });
    if (!supplier) {
      throw new NotFoundException(`Supplier ${id} not found`);
    }
    return mapSupplierToResponse(supplier);
  }

  async update(id: number, dto: UpdateSupplierDto, updatedBy: bigint) {
    const { confirmDuplicate, ...fields } = dto;
    if (Object.keys(fields).length === 0) {
      throw new BadRequestException('At least one field must be provided');
    }

    const name = dto.name === undefined ? undefined : this.validateName(dto.name);
    const phone = dto.phone === undefined ? undefined : this.validatePhone(dto.phone);
    const email = dto.email === undefined ? undefined : this.validateEmail(dto.email);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Row lock until commit: two renames at the same moment run one after the other, so the
        // audit "before" is always the real previous name (same pattern as products, IMS-10.1)
        await tx.$queryRaw`SELECT id FROM suppliers WHERE id = ${BigInt(id)} FOR UPDATE`;
        const supplier = await tx.supplier.findUnique({
          where: { id: BigInt(id) },
          select: { id: true, name: true },
        });
        if (!supplier) {
          throw new NotFoundException(`Supplier ${id} not found`);
        }

        const renamed = name !== undefined && name !== supplier.name;
        const existing = renamed ? await this.findDuplicate(tx, name, supplier.id) : null;
        if (existing && confirmDuplicate !== true) {
          throw this.duplicateName(existing);
        }

        const updated = await tx.supplier.update({
          where: { id: BigInt(id) },
          data: {
            name,
            contactPerson: dto.contactPerson,
            phone,
            email,
            address: dto.address,
            isActive: dto.isActive,
          },
          select: SUPPLIER_SELECT,
        });

        if (existing) {
          await this.auditDuplicateConfirmed(tx, {
            supplierId: supplier.id,
            userId: updatedBy,
            previousName: supplier.name,
            name: updated.name,
            matched: existing,
          });
        }
        return mapSupplierToResponse(updated);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundException(`Supplier ${id} not found`);
      }
      this.rethrowConstraint(e);
    }
  }
}
