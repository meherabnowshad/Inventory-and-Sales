import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../services/api';
import {
  cancelPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  orderPurchaseOrder,
  updatePurchaseOrder,
} from '../services/purchaseOrders';
import type { PurchaseOrder, PurchaseOrderInput } from '../services/purchaseOrders';

// IMS-20: the five IMS-19 purchase order routes, as the entry screen calls them

const purchaseOrder: PurchaseOrder = {
  id: 7,
  poNumber: 'PO-2026-000777',
  status: 'DRAFT',
  supplier: { id: 1, name: 'Tech Source BD' },
  orderDate: '2026-12-28',
  expectedDate: null,
  total: '1400.00',
  receivedBy: null,
  receivedAt: null,
  createdAt: '2026-12-28T10:00:00.000Z',
  updatedAt: '2026-12-28T10:00:00.000Z',
  allowedNextStatuses: ['ORDERED', 'CANCELLED'],
  lines: [
    {
      id: 11,
      productId: 3,
      sku: 'MS-OP720',
      productName: 'A4Tech OP-720 Wired Mouse',
      quantity: 2,
      unitCost: '700.00',
      lineTotal: '1400.00',
    },
  ],
};

const input: PurchaseOrderInput = {
  supplierId: 1,
  orderDate: '2026-12-28',
  expectedDate: null,
  lines: [{ productId: 3, quantity: 2, unitCost: 700 }],
};

describe('purchase orders API (IMS-20)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a Draft with POST /purchase-orders and returns the order', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ data: purchaseOrder } as never);

    await expect(createPurchaseOrder(input)).resolves.toEqual(purchaseOrder);
    expect(apiClient.post).toHaveBeenCalledWith('/purchase-orders', input);
  });

  it('reads one order with GET /purchase-orders/:id', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: purchaseOrder } as never);

    await expect(getPurchaseOrder(7)).resolves.toEqual(purchaseOrder);
    expect(apiClient.get).toHaveBeenCalledWith('/purchase-orders/7');
  });

  it('edits with PATCH /purchase-orders/:id and sends a null expected date as null (clears it)', async () => {
    vi.spyOn(apiClient, 'patch').mockResolvedValueOnce({ data: purchaseOrder } as never);

    await expect(updatePurchaseOrder(7, input)).resolves.toEqual(purchaseOrder);
    expect(apiClient.patch).toHaveBeenCalledWith('/purchase-orders/7', input);
    const body = vi.mocked(apiClient.patch).mock.calls[0][1] as PurchaseOrderInput;
    expect(body.expectedDate).toBeNull();
  });

  it('orders with POST /purchase-orders/:id/order and no body', async () => {
    const ordered = { ...purchaseOrder, status: 'ORDERED' as const };
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ data: ordered } as never);

    await expect(orderPurchaseOrder(7)).resolves.toEqual(ordered);
    expect(apiClient.post).toHaveBeenCalledWith('/purchase-orders/7/order');
  });

  it('cancels with POST /purchase-orders/:id/cancel and no body', async () => {
    const cancelled = { ...purchaseOrder, status: 'CANCELLED' as const };
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ data: cancelled } as never);

    await expect(cancelPurchaseOrder(7)).resolves.toEqual(cancelled);
    expect(apiClient.post).toHaveBeenCalledWith('/purchase-orders/7/cancel');
  });

  it('lets a failed request reach the caller, so the screen can show the server message', async () => {
    const failure = new Error('request failed');
    vi.spyOn(apiClient, 'post').mockRejectedValueOnce(failure);

    await expect(orderPurchaseOrder(7)).rejects.toBe(failure);
  });
});
