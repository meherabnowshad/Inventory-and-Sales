import { Prisma } from '@prisma/client';
import { allowedNextStatuses } from './purchase-order-status';

// Shape read by purchase-orders.service.ts (PO_INCLUDE) and returned by every purchase order route
export interface PurchaseOrderRecord {
  id: bigint;
  poNumber: string;
  status: string;
  orderDate: Date;
  expectedDate: Date | null;
  total: Prisma.Decimal;
  receivedBy: bigint | null;
  receivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  supplier: { id: bigint; name: string };
  lines: {
    id: bigint;
    productId: bigint;
    quantity: number;
    unitCost: Prisma.Decimal;
    lineTotal: Prisma.Decimal | null;
    product: { sku: string; name: string };
  }[];
}

// Date columns come back as midnight UTC; the API shows only the day
const day = (date: Date) => date.toISOString().slice(0, 10);

export function mapPurchaseOrderToResponse(po: PurchaseOrderRecord) {
  return {
    id: Number(po.id),
    poNumber: po.poNumber,
    status: po.status,
    supplier: { id: Number(po.supplier.id), name: po.supplier.name },
    orderDate: day(po.orderDate),
    expectedDate: po.expectedDate ? day(po.expectedDate) : null,
    total: po.total.toFixed(2),
    receivedBy: po.receivedBy === null ? null : Number(po.receivedBy),
    receivedAt: po.receivedAt,
    createdAt: po.createdAt,
    updatedAt: po.updatedAt,
    // The entry screen (IMS-20) shows Order and Cancel only for the statuses listed here
    allowedNextStatuses: [...allowedNextStatuses(po.status)],
    lines: po.lines.map((line) => ({
      id: Number(line.id),
      productId: Number(line.productId),
      sku: line.product.sku,
      productName: line.product.name,
      quantity: line.quantity,
      unitCost: line.unitCost.toFixed(2),
      lineTotal: (line.lineTotal ?? line.unitCost.mul(line.quantity)).toFixed(2),
    })),
  };
}
