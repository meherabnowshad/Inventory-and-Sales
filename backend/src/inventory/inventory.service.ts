import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { UserRole } from '../auth/constants/roles';
import { PrismaService } from '../prisma/prisma.service';
import { ListStockQueryDto } from './dto/list-stock-query.dto';

const ROLES_THAT_SEE_INACTIVE: readonly string[] = [UserRole.Administrator, UserRole.StoreStaff];

type StockProduct = Prisma.ProductGetPayload<{
  include: { category: { select: { name: true } } };
}>;

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(private readonly prisma: PrismaService) {}

  // A database error is not caught here: it reaches Nest's default handler, which answers 500
  // "Internal server error" and keeps the real message in the server log (SEC10-1, NFR-SEC-04).
  // It used to answer 200 with success:false and the raw error message
  async getProducts() {
    const products = await this.prisma.product.findMany({
      include: {
        category: {
          select: { name: true },
        },
      },
      orderBy: { id: 'asc' },
    });

    const formatted = products.map((p) => ({
      id: p.id.toString(),
      sku: p.sku,
      name: p.name,
      category: p.category.name,
      purchasePrice: p.purchasePrice.toString(),
      price: p.sellingPrice.toString(),
      stock: p.stockQty,
      minStock: p.minStock,
      isActive: p.isActive,
    }));

    return {
      success: true,
      data: formatted,
      message: 'Products fetched successfully from database',
    };
  }

  private toStockItem(product: StockProduct, role: string) {
    if (product.stockQty < 0) {
      this.logger.warn(product.id.toString());
    }
    // BR-01 / FR-INV-08: clamp defensively if the database CHECK is ever bypassed.
    const stockQty = Math.max(0, product.stockQty);

    return {
      id: Number(product.id),
      sku: product.sku,
      name: product.name,
      categoryId: product.categoryId,
      categoryName: product.category.name,
      stockQty,
      minStock: product.minStock,
      lowStock: stockQty < product.minStock,
      ...(ROLES_THAT_SEE_INACTIVE.includes(role) && { isActive: product.isActive }),
    };
  }

  async listStock(query: ListStockQueryDto, role: string) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    // NFR-SEC-01: roles outside the inactive-product allow-list always see active stock only.
    const status = ROLES_THAT_SEE_INACTIVE.includes(role) ? (query.status ?? 'active') : 'active';
    const where: Prisma.ProductWhereInput = {
      ...(status === 'active' && { isActive: true }),
      ...(status === 'inactive' && { isActive: false }),
      ...(query.categoryId !== undefined && { categoryId: query.categoryId }),
      // BR-10: compare each row to its own threshold; low stock is strictly below minStock.
      ...(query.lowStock === true && {
        stockQty: { lt: this.prisma.product.fields.minStock },
      }),
      ...(query.lowStock === false && {
        stockQty: { gte: this.prisma.product.fields.minStock },
      }),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        include: { category: { select: { name: true } } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.product.count({ where }),
    ]);

    return {
      items: rows.map((product) => this.toStockItem(product, role)),
      page,
      pageSize,
      total,
    };
  }

  async getStock(id: number, role: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: BigInt(id) },
      include: { category: { select: { name: true } } },
    });
    if (!product || (!ROLES_THAT_SEE_INACTIVE.includes(role) && !product.isActive)) {
      throw new NotFoundException(`Product ${id} not found`);
    }
    return this.toStockItem(product, role);
  }
}
