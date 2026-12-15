import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { mapCustomerToResponse } from './customer.mapper';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { ListCustomersQueryDto } from './dto/list-customers-query.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';

// Columns returned to the client; created_by stays inside the server
const CUSTOMER_SELECT = {
  id: true,
  name: true,
  phone: true,
  email: true,
  address: true,
  isWalkIn: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CustomerSelect;

// Business rules for customers (FR-CUS-01 to 03), used by customers.controller.ts
@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateCustomerDto, createdBy: bigint) {
    await this.assertPhoneFree(dto.phone);
    try {
      const customer = await this.prisma.customer.create({
        data: {
          name: dto.name,
          phone: dto.phone,
          email: dto.email ?? null,
          address: dto.address ?? null,
          createdBy,
        },
        select: CUSTOMER_SELECT,
      });
      return mapCustomerToResponse(customer);
    } catch (e) {
      return this.rethrowSaveError(e, dto.phone);
    }
  }

  async findAll(query: ListCustomersQueryDto) {
    const page = query.page ?? 1;
    const size = query.size ?? 20;
    const skip = (page - 1) * size;
    if (!Number.isSafeInteger(skip) || skip < 0) {
      throw new BadRequestException('page must produce a safe integer offset');
    }
    // Escape \ % _ so they are searched as normal characters, not as wildcards
    const searchTerm = query.q?.trim().replace(/[\\%_]/g, (character) => `\\${character}`);
    const where: Prisma.CustomerWhereInput = {
      ...(query.status === 'active'
        ? { isActive: true }
        : query.status === 'inactive'
          ? { isActive: false }
          : {}),
      ...(searchTerm
        ? {
            OR: [
              { name: { contains: searchTerm, mode: 'insensitive' as const } },
              { phone: { contains: searchTerm } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.customer.findMany({
        where,
        select: CUSTOMER_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip,
        take: size,
      }),
      this.prisma.customer.count({ where }),
    ]);

    return { items: items.map(mapCustomerToResponse), page, size, total };
  }

  async findOne(id: number) {
    return mapCustomerToResponse(await this.findRow(id));
  }

  async update(id: number, dto: UpdateCustomerDto) {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException('At least one field must be provided');
    }
    const current = await this.findRow(id);
    if (current.isWalkIn) {
      throw new UnprocessableEntityException({
        code: 'WALK_IN_LOCKED',
        message: 'The walk-in customer cannot be edited, deactivated or reactivated',
      });
    }
    if (dto.phone !== undefined) {
      await this.assertPhoneFree(dto.phone, current.id);
    }

    try {
      const updated = await this.prisma.customer.update({
        where: { id: current.id },
        data: {
          name: dto.name,
          phone: dto.phone,
          email: dto.email,
          address: dto.address,
          isActive: dto.isActive,
        },
        select: CUSTOMER_SELECT,
      });
      return mapCustomerToResponse(updated);
    } catch (e) {
      return this.rethrowSaveError(e, dto.phone, current.id);
    }
  }

  private async findRow(id: number) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: BigInt(id) },
      select: CUSTOMER_SELECT,
    });
    if (!customer) {
      throw new NotFoundException(`Customer ${id} not found`);
    }
    return customer;
  }

  // 409 when another customer (active or inactive) already has this phone
  private async assertPhoneFree(phone: string, ownId?: bigint) {
    const existing = await this.prisma.customer.findUnique({
      where: { phone },
      select: { id: true, name: true, isActive: true },
    });
    if (existing && existing.id !== ownId) {
      throw new ConflictException({
        code: 'PHONE_TAKEN',
        message: existing.isActive
          ? 'This phone number is already used by another customer'
          : 'This phone number belongs to an inactive customer. Reactivate that customer instead',
        // The screen (IMS-17) uses this to offer "Reactivate"
        existing: { id: Number(existing.id), name: existing.name, isActive: existing.isActive },
      });
    }
  }

  // Two saves at the same moment: the unique index stops the second one, answer it with the same 409
  private async rethrowSaveError(e: unknown, phone?: string, ownId?: bigint): Promise<never> {
    if (
      phone !== undefined &&
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === 'P2002'
    ) {
      await this.assertPhoneFree(phone, ownId);
    }
    throw e;
  }
}
