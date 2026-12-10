import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Algorithm, hash } from '@node-rs/argon2';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { ListUsersQueryDto } from './dto/list-users-query.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { mapUserToResponse } from './user.mapper';

const USER_SELECT = {
  id: true,
  name: true,
  username: true,
  email: true,
  isActive: true,
  mustResetPw: true,
  createdAt: true,
  updatedAt: true,
  role: { select: { name: true } },
} as Prisma.UserSelect;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  private writeAudit(
    tx: Prisma.TransactionClient,
    entityId: bigint,
    userId: bigint,
    action: string,
    beforeJson: Prisma.InputJsonValue | null,
    afterJson: Prisma.InputJsonValue | null,
  ) {
    return tx.auditLog.create({
      data: {
        entity: 'USER',
        entityId,
        action,
        beforeJson: beforeJson ?? Prisma.DbNull,
        afterJson: afterJson ?? Prisma.DbNull,
        userId,
      },
    });
  }

  private rethrowUnique(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const targets = e.meta?.target as string[] | string | undefined;
      const target = Array.isArray(targets) ? targets.join(',') : (targets ?? '');
      if (target.includes('users_username_ci') || target.includes('username')) {
        throw new ConflictException({
          code: 'USERNAME_TAKEN',
          message: 'A user with this username already exists (case is ignored)',
        });
      }
      if (target.includes('users_email_ci') || target.includes('email')) {
        throw new ConflictException({
          code: 'EMAIL_TAKEN',
          message: 'A user with this email already exists (case is ignored)',
        });
      }
    }
    throw e;
  }

  private async getRole(tx: Prisma.TransactionClient, roleName: string) {
    const role = await tx.role.findUnique({
      where: { name: roleName },
      select: { id: true, name: true },
    });
    if (!role) {
      throw new BadRequestException(`Unknown role: ${roleName}`);
    }
    return role;
  }

  async findAll(query: ListUsersQueryDto) {
    const page = query.page ?? 1;
    const size = query.size ?? 20;
    const skip = (page - 1) * size;
    if (!Number.isSafeInteger(skip) || skip < 0) {
      throw new BadRequestException('page must produce a safe integer offset');
    }
    const where: Prisma.UserWhereInput = {
      ...(query.status === 'active'
        ? { isActive: true }
        : query.status === 'inactive'
          ? { isActive: false }
          : {}),
      ...(query.role ? { role: { name: query.role } } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' as const } },
              { username: { contains: query.q, mode: 'insensitive' as const } },
              { email: { contains: query.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: USER_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip,
        take: size,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items: items.map(mapUserToResponse),
      page,
      size,
      total,
    };
  }

  async findOne(id: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(id) },
      select: USER_SELECT,
    });
    if (!user) {
      throw new NotFoundException(`User ${id} not found`);
    }
    return mapUserToResponse(user);
  }

  async findAudit(id: number) {
    const userId = BigInt(id);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException(`User ${id} not found`);
    }

    const entries = await this.prisma.auditLog.findMany({
      where: { entity: 'USER', entityId: userId },
      include: { user: { select: { username: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });

    return {
      items: entries.map((entry) => ({
        id: Number(entry.id),
        action: entry.action,
        actorUserId: Number(entry.userId),
        actorName: entry.user.username,
        before: entry.beforeJson,
        after: entry.afterJson,
        createdAt: entry.createdAt,
      })),
    };
  }

  async create(dto: CreateUserDto, createdBy: bigint) {
    const passwordHash = await hash(dto.temporaryPassword, {
      algorithm: Algorithm.Argon2id,
    });

    try {
      return await this.prisma.$transaction(async (tx) => {
        const role = await this.getRole(tx, dto.role);
        const user = await tx.user.create({
          data: {
            name: dto.name,
            username: dto.username,
            email: dto.email,
            passwordHash,
            roleId: role.id,
            ...({ mustResetPw: true } as object),
            isActive: true,
            createdBy,
          },
          select: USER_SELECT,
        });
        await this.writeAudit(tx, user.id, createdBy, 'USER_CREATED', null, {
          id: Number(user.id),
          name: user.name,
          username: user.username,
          email: user.email,
          role: user.role.name,
          isActive: user.isActive,
        });
        return mapUserToResponse(user);
      });
    } catch (e) {
      this.rethrowUnique(e);
    }
  }

  async update(id: number, dto: UpdateUserDto, currentAdminId: bigint) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id: BigInt(id) },
        select: {
          id: true,
          name: true,
          email: true,
          isActive: true,
          role: { select: { name: true } },
        },
      });
      if (!existing) {
        throw new NotFoundException(`User ${id} not found`);
      }

      if (existing.id === currentAdminId) {
        if (dto.isActive === false || (dto.role !== undefined && dto.role !== existing.role.name)) {
          throw new ConflictException({
            code: 'CANNOT_MODIFY_OWN_ACCOUNT',
            message: 'You cannot deactivate or change the role of your own administrator account',
          });
        }
      }

      const roleName = dto.role !== undefined ? dto.role : existing.role.name;
      const roleChanged = dto.role !== undefined && dto.role !== existing.role.name;
      const activeChanged = dto.isActive !== undefined && dto.isActive !== existing.isActive;
      const beforeDetails: { name?: string; email?: string } = {};
      const afterDetails: { name?: string; email?: string } = {};
      if (dto.name !== undefined && dto.name !== existing.name) {
        beforeDetails.name = existing.name;
        afterDetails.name = dto.name;
      }
      if (dto.email !== undefined && dto.email !== existing.email) {
        beforeDetails.email = existing.email;
        afterDetails.email = dto.email;
      }
      let roleId: number | undefined;
      if (dto.role !== undefined) {
        roleId = (await this.getRole(tx, dto.role)).id;
      }

      if (dto.isActive === false && existing.isActive && roleName === 'Administrator') {
        const activeAdminCount = await tx.user.count({
          where: {
            isActive: true,
            role: { name: 'Administrator' },
          },
        });
        if (activeAdminCount <= 1) {
          throw new ConflictException({
            code: 'LAST_ADMIN',
            message: 'The last active Administrator cannot be deactivated',
          });
        }
      }

      if (
        dto.role !== undefined &&
        dto.role !== 'Administrator' &&
        existing.role.name === 'Administrator' &&
        existing.isActive
      ) {
        const activeAdminCount = await tx.user.count({
          where: {
            isActive: true,
            role: { name: 'Administrator' },
          },
        });
        if (activeAdminCount <= 1) {
          throw new ConflictException({
            code: 'LAST_ADMIN',
            message: 'The last active Administrator cannot be demoted',
          });
        }
      }

      try {
        const updated = await tx.user.update({
          where: { id: BigInt(id) },
          data: {
            name: dto.name,
            email: dto.email,
            ...(roleId !== undefined ? { roleId } : {}),
            isActive: dto.isActive,
          },
          select: USER_SELECT,
        });

        if (dto.isActive === false && existing.isActive) {
          await tx.refreshToken.updateMany({
            where: { userId: BigInt(id), revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }

        if (roleChanged) {
          await this.writeAudit(
            tx,
            existing.id,
            currentAdminId,
            'ROLE_CHANGED',
            { role: existing.role.name },
            { role: updated.role.name },
          );
        }
        if (activeChanged) {
          await this.writeAudit(
            tx,
            existing.id,
            currentAdminId,
            dto.isActive ? 'USER_REACTIVATED' : 'USER_DEACTIVATED',
            { isActive: existing.isActive },
            { isActive: updated.isActive },
          );
        }
        if (Object.keys(afterDetails).length > 0) {
          await this.writeAudit(
            tx,
            existing.id,
            currentAdminId,
            'USER_UPDATED',
            beforeDetails,
            afterDetails,
          );
        }

        return mapUserToResponse(updated);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
          throw new NotFoundException(`User ${id} not found`);
        }
        this.rethrowUnique(e);
      }
    });
  }
}
