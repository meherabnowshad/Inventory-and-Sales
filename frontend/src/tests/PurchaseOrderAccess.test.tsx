import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import * as api from '../services/api';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../services/api';
import * as purchaseOrdersApi from '../services/purchaseOrders';
import type { PurchaseOrder } from '../services/purchaseOrders';
import type { UserRole } from '../types/auth';

// IMS-20: opens the real App at a purchase order address, so the test covers the route guard,
// the route order (new before :id) and the sidebar link

const ORDER: PurchaseOrder = {
  id: 5,
  poNumber: 'PO-2026-000005',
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

function openAs(role: UserRole, path: string) {
  const user = { id: 1, name: 'Test User', username: 'test', email: 't@example.com', role };
  localStorage.setItem(TOKEN_STORAGE_KEY, 'token');
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
  vi.spyOn(api, 'getProfileApi').mockResolvedValue(user); // no real request for the session check
  window.history.pushState({}, '', path);
  render(<App />);
}

describe('Purchase order access (IMS-20)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.spyOn(purchaseOrdersApi, 'getPurchaseOrder').mockResolvedValue(ORDER);
  });

  it.each<UserRole>(['Administrator', 'Store Staff'])(
    '%s sees the menu link and the new order screen',
    async (role) => {
      openAs(role, '/purchase-orders/new');

      expect(
        await screen.findByRole('heading', { name: 'New purchase order' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Purchase orders' })).toHaveAttribute(
        'href',
        '/purchase-orders/new',
      );
      // "new" is a screen of its own, not an order id to load
      expect(purchaseOrdersApi.getPurchaseOrder).not.toHaveBeenCalled();
    },
  );

  it.each<UserRole>(['Administrator', 'Store Staff'])(
    '%s opens an existing order at /purchase-orders/5',
    async (role) => {
      openAs(role, '/purchase-orders/5');

      expect(
        await screen.findByRole('heading', { name: 'Purchase order PO-2026-000005' }),
      ).toBeInTheDocument();
      expect(purchaseOrdersApi.getPurchaseOrder).toHaveBeenCalledWith(5);
    },
  );

  it.each(['/purchase-orders/new', '/purchase-orders/5'])(
    'Sales Staff gets Access Denied at %s, no menu link and no API call',
    async (path) => {
      openAs('Sales Staff', path);

      expect(await screen.findByText(/access denied/i)).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Purchase orders' })).not.toBeInTheDocument();
      expect(purchaseOrdersApi.getPurchaseOrder).not.toHaveBeenCalled();
    },
  );
});
