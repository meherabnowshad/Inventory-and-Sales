import { ConflictException } from '@nestjs/common';

export const PURCHASE_ORDER_STATUSES = ['DRAFT', 'ORDERED', 'RECEIVED', 'CANCELLED'] as const;

export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const ALLOWED_TRANSITIONS = {
  DRAFT: ['ORDERED', 'CANCELLED'],
  ORDERED: ['RECEIVED', 'CANCELLED'],
  RECEIVED: [],
  CANCELLED: [],
} as const satisfies Record<PurchaseOrderStatus, readonly PurchaseOrderStatus[]>;

const isPurchaseOrderStatus = (status: string): status is PurchaseOrderStatus =>
  PURCHASE_ORDER_STATUSES.some((knownStatus) => knownStatus === status);

export const isFinalStatus = (status: string): boolean =>
  isPurchaseOrderStatus(status) && ALLOWED_TRANSITIONS[status].length === 0;

export const allowedNextStatuses = (from: string): readonly PurchaseOrderStatus[] =>
  isPurchaseOrderStatus(from) ? ALLOWED_TRANSITIONS[from] : [];

export const canTransition = (from: string, to: string): boolean =>
  allowedNextStatuses(from).some((status) => status === to);

export const assertTransition = (from: string, to: string): void => {
  const allowed = allowedNextStatuses(from);
  if (!allowed.some((status) => status === to)) {
    throw new ConflictException({
      code: 'INVALID_PO_TRANSITION',
      message: `Cannot transition purchase order from ${from} to ${to}`,
      from,
      to,
      allowed,
    });
  }
};
