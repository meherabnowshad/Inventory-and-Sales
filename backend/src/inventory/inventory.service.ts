import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class InventoryService {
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
}
