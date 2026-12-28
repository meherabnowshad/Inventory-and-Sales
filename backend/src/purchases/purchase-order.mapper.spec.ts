import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { mapPurchaseOrderToResponse, PurchaseOrderRecord } from './purchase-order.mapper';

describe('mapPurchaseOrderToResponse (IMS-19)', () => {
  const record = (over: Partial<PurchaseOrderRecord> = {}): PurchaseOrderRecord => ({
    id: BigInt(12),
    poNumber: 'PO-2026-000004',
    status: 'DRAFT',
    orderDate: new Date('2026-12-28T00:00:00.000Z'),
    expectedDate: null,
    total: new Prisma.Decimal('35000'),
    receivedBy: null,
    receivedAt: null,
    createdAt: new Date('2026-12-28T05:00:00Z'),
    updatedAt: new Date('2026-12-28T05:00:00Z'),
    supplier: { id: BigInt(3), name: 'Tech Source BD' },
    lines: [
      {
        id: BigInt(1),
        productId: BigInt(7),
        quantity: 50,
        unitCost: new Prisma.Decimal('700'),
        lineTotal: new Prisma.Decimal('35000'),
        product: { sku: 'KB-K120', name: 'Keyboard K120' },
      },
    ],
    ...over,
  });

  it('shows ids as numbers, money with 2 decimals and dates as plain days', () => {
    expect(
      mapPurchaseOrderToResponse(record({ expectedDate: new Date('2027-01-05T00:00:00Z') })),
    ).toMatchObject({
      id: 12,
      poNumber: 'PO-2026-000004',
      supplier: { id: 3, name: 'Tech Source BD' },
      orderDate: '2026-12-28',
      expectedDate: '2027-01-05',
      total: '35000.00',
      lines: [{ id: 1, productId: 7, sku: 'KB-K120', unitCost: '700.00', lineTotal: '35000.00' }],
    });
  });

  it('lists the statuses the PO may move to, empty for a final one', () => {
    expect(mapPurchaseOrderToResponse(record()).allowedNextStatuses).toEqual([
      'ORDERED',
      'CANCELLED',
    ]);
    expect(mapPurchaseOrderToResponse(record({ status: 'ORDERED' })).allowedNextStatuses).toEqual([
      'RECEIVED',
      'CANCELLED',
    ]);
    expect(mapPurchaseOrderToResponse(record({ status: 'CANCELLED' })).allowedNextStatuses).toEqual(
      [],
    );
  });

  it('works out a line total when the database value is missing', () => {
    const base = record();
    const result = mapPurchaseOrderToResponse({
      ...base,
      lines: [{ ...base.lines[0], lineTotal: null }],
    });
    expect(result.lines[0].lineTotal).toBe('35000.00');
  });
});
