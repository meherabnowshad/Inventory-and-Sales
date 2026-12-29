import { apiClient } from './api';

// IMS-20: the screen for the IMS-19 purchase order API (FR-PO-01 to FR-PO-03).
// Every /api/purchase-orders route is open to Administrator and Store Staff only.
// There is no list route yet (IMS-23), so an order is always opened by its id

export type PurchaseOrderStatus = 'DRAFT' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';

export interface PurchaseOrderLine {
  id: number;
  productId: number;
  sku: string;
  productName: string;
  quantity: number;
  unitCost: string; // text with 2 decimals, like "700.00"
  lineTotal: string;
}

export interface PurchaseOrder {
  id: number;
  poNumber: string;
  status: PurchaseOrderStatus;
  supplier: { id: number; name: string };
  orderDate: string; // YYYY-MM-DD
  expectedDate: string | null;
  total: string; // set by the server, text with 2 decimals
  receivedBy: number | null;
  receivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  // The statuses the order may move to now. The screen shows its buttons from this list
  allowedNextStatuses: PurchaseOrderStatus[];
  lines: PurchaseOrderLine[];
}

// Body of create and edit. The server sets status, total and poNumber. On edit, lines replaces all lines
export interface PurchaseOrderInput {
  supplierId: number;
  orderDate: string;
  expectedDate: string | null; // null clears the expected date
  lines: { productId: number; quantity: number; unitCost: number }[];
}

export async function createPurchaseOrder(input: PurchaseOrderInput): Promise<PurchaseOrder> {
  const response = await apiClient.post<PurchaseOrder>('/purchase-orders', input);
  return response.data;
}

export async function getPurchaseOrder(id: number): Promise<PurchaseOrder> {
  const response = await apiClient.get<PurchaseOrder>(`/purchase-orders/${id}`);
  return response.data;
}

// Draft only. A non-Draft order answers 409 PURCHASE_ORDER_NOT_EDITABLE
export async function updatePurchaseOrder(
  id: number,
  input: PurchaseOrderInput,
): Promise<PurchaseOrder> {
  const response = await apiClient.patch<PurchaseOrder>(`/purchase-orders/${id}`, input);
  return response.data;
}

// Draft to Ordered. Refused with 422 if the supplier or a product is inactive, or there is no line
export async function orderPurchaseOrder(id: number): Promise<PurchaseOrder> {
  const response = await apiClient.post<PurchaseOrder>(`/purchase-orders/${id}/order`);
  return response.data;
}

// Draft or Ordered to Cancelled
export async function cancelPurchaseOrder(id: number): Promise<PurchaseOrder> {
  const response = await apiClient.post<PurchaseOrder>(`/purchase-orders/${id}/cancel`);
  return response.data;
}
