import { describe, expect, it, vi } from 'vitest';
import { InventoryService } from './inventory.service';

describe('InventoryService (SEC10-1, NFR-SEC-04)', () => {
  it('does not turn a database error into a 200 answer with the raw error message', async () => {
    const prisma = {
      product: {
        findMany: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432')),
      },
    };
    const service = new InventoryService(prisma as never);

    // the error goes on to Nest's default handler (500 "Internal server error"), so the
    // database address never reaches the client
    await expect(service.getProducts()).rejects.toThrow('ECONNREFUSED');
  });

  it('returns the product list', async () => {
    const prisma = {
      product: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: BigInt(1),
            sku: 'KB-K120',
            name: 'Logitech K120 Keyboard',
            category: { name: 'Keyboards' },
            purchasePrice: { toString: () => '700' },
            sellingPrice: { toString: () => '950' },
            stockQty: 50,
            minStock: 10,
            isActive: true,
          },
        ]),
      },
    };
    const service = new InventoryService(prisma as never);

    const result = await service.getProducts();

    expect(result.success).toBe(true);
    expect(result.data).toEqual([
      expect.objectContaining({ id: '1', sku: 'KB-K120', price: '950', stock: 50 }),
    ]);
  });
});
