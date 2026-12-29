import { describe, expect, it } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  isPoNumberTaken,
  translatePurchaseOrderError,
  translateReceiveError,
} from './purchase-order-errors';

// Text Prisma 5.22 puts in the error when a PostgreSQL trigger refuses a change (seen against the local database)
const triggerError = (sqlState: string, message: string) =>
  new Prisma.PrismaClientUnknownRequestError(
    `Invalid prisma.purchaseOrder.update() invocation:\n\nError occurred during query execution:\nConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "${sqlState}", message: "${message}", severity: "ERROR", detail: None, column: None, hint: None }), transient: false })`,
    { clientVersion: '5.22.0' },
  );

describe('translatePurchaseOrderError (IMS-19: database refusal becomes 409, never 500)', () => {
  it('maps the header and line DRAFT-only triggers to PURCHASE_ORDER_NOT_EDITABLE', () => {
    for (const message of [
      'Purchase order header fields can only be changed while the order is DRAFT (order PO-2026-000004 is ORDERED)',
      'Purchase order lines can only be changed while the order is DRAFT (order PO-2026-000004 is CANCELLED)',
    ]) {
      const result = translatePurchaseOrderError(triggerError('23514', message));
      expect(result).toBeInstanceOf(ConflictException);
      expect((result as ConflictException).getResponse()).toMatchObject({
        code: 'PURCHASE_ORDER_NOT_EDITABLE',
      });
    }
  });

  it('maps the status transition trigger to INVALID_TRANSITION built from the two statuses', () => {
    const result = translatePurchaseOrderError(
      triggerError('23514', 'Invalid purchase order status change: ORDERED -> DRAFT (order PO-1)'),
    );
    expect(result).toBeInstanceOf(ConflictException);
    expect((result as ConflictException).getResponse()).toEqual({
      code: 'INVALID_TRANSITION',
      message: 'Cannot transition purchase order from ORDERED to DRAFT',
      from: 'ORDERED',
      to: 'DRAFT',
    });
  });

  it('maps any other check violation to a generic 409 without database text', () => {
    const result = translatePurchaseOrderError(
      triggerError('23514', 'new row violates check constraint "purchase_orders_total_check"'),
    );
    expect((result as ConflictException).getResponse()).toEqual({
      code: 'PURCHASE_ORDER_RULE_VIOLATION',
      message: 'The purchase order rules do not allow this change',
    });
  });

  it('maps a foreign key failure (P2003) to 400 without naming only supplier or product', () => {
    const result = translatePurchaseOrderError(
      new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: '5.22.0' }),
    );
    expect(result).toBeInstanceOf(BadRequestException);
    expect((result as BadRequestException).getResponse()).toMatchObject({
      code: 'REFERENCE_NOT_FOUND',
      message: expect.stringContaining('supplier, product or user'),
    });
  });

  it('answers 503 "busy, try again" for a lock wait timeout (P2028), a conflict (P2034) and a deadlock (40P01)', () => {
    const errors = [
      new Prisma.PrismaClientKnownRequestError('timeout', {
        code: 'P2028',
        clientVersion: '5.22.0',
      }),
      new Prisma.PrismaClientKnownRequestError('conflict', {
        code: 'P2034',
        clientVersion: '5.22.0',
      }),
      triggerError('40P01', 'deadlock detected'),
    ];
    for (const error of errors) {
      const result = translatePurchaseOrderError(error);
      expect(result).toBeInstanceOf(ServiceUnavailableException);
      expect((result as ServiceUnavailableException).getResponse()).toMatchObject({
        code: 'PURCHASE_ORDER_BUSY',
      });
    }
  });

  // A failed $queryRaw (the row lock, next_purchase_order_number()) arrives as P2010 with the SQLSTATE in meta (probed on the local database)
  it('answers 503 "busy, try again" when a raw query (row lock) is refused with a deadlock', () => {
    const rawDeadlock = new Prisma.PrismaClientKnownRequestError('Raw query failed', {
      code: 'P2010',
      clientVersion: '5.22.0',
      meta: { code: '40P01', message: 'ERROR: deadlock detected' },
    });
    const result = translatePurchaseOrderError(rawDeadlock);
    expect(result).toBeInstanceOf(ServiceUnavailableException);
    expect((result as ServiceUnavailableException).getResponse()).toMatchObject({
      code: 'PURCHASE_ORDER_BUSY',
    });
  });

  it('leaves an integer out-of-range SQLSTATE unchanged', () => {
    const error = triggerError('22003', 'integer out of range');
    expect(translatePurchaseOrderError(error)).toBe(error);
  });

  it('leaves a raw query error with another SQLSTATE unchanged', () => {
    const rawOther = new Prisma.PrismaClientKnownRequestError('Raw query failed', {
      code: 'P2010',
      clientVersion: '5.22.0',
      meta: { code: '22012', message: 'ERROR: division by zero' },
    });
    expect(translatePurchaseOrderError(rawOther)).toBe(rawOther);
  });

  it('leaves HTTP errors and unknown errors unchanged', () => {
    const http = new NotFoundException('x');
    expect(translatePurchaseOrderError(http)).toBe(http);
    const other = new Error('boom');
    expect(translatePurchaseOrderError(other)).toBe(other);
    const otherState = triggerError('42883', 'function does not exist');
    expect(translatePurchaseOrderError(otherState)).toBe(otherState);
  });
});

describe('translateReceiveError (IMS-21 stock overflow)', () => {
  it('maps an integer out-of-range SQLSTATE to STOCK_QUANTITY_TOO_LARGE', () => {
    const result = translateReceiveError(triggerError('22003', 'integer out of range'));
    expect(result).toBeInstanceOf(UnprocessableEntityException);
    expect((result as UnprocessableEntityException).getResponse()).toEqual({
      code: 'STOCK_QUANTITY_TOO_LARGE',
      message:
        'Receiving this order would make the stock of a product larger than the system can hold',
    });
  });

  it('maps Prisma P2020 to STOCK_QUANTITY_TOO_LARGE', () => {
    const result = translateReceiveError(
      new Prisma.PrismaClientKnownRequestError('value out of range', {
        code: 'P2020',
        clientVersion: '5.22.0',
      }),
    );
    expect(result).toBeInstanceOf(UnprocessableEntityException);
    expect((result as UnprocessableEntityException).getResponse()).toEqual({
      code: 'STOCK_QUANTITY_TOO_LARGE',
      message:
        'Receiving this order would make the stock of a product larger than the system can hold',
    });
  });

  it('delegates a status-trigger error to INVALID_TRANSITION', () => {
    const result = translateReceiveError(
      triggerError('23514', 'Invalid purchase order status change: ORDERED -> DRAFT (order PO-1)'),
    );
    expect(result).toBeInstanceOf(ConflictException);
    expect((result as ConflictException).getResponse()).toEqual({
      code: 'INVALID_TRANSITION',
      message: 'Cannot transition purchase order from ORDERED to DRAFT',
      from: 'ORDERED',
      to: 'DRAFT',
    });
  });
});

describe('isPoNumberTaken (IMS-19 create retry)', () => {
  const unique = (target: unknown) =>
    new Prisma.PrismaClientKnownRequestError('unique', {
      code: 'P2002',
      clientVersion: '5.22.0',
      meta: { target },
    });

  it('is true only for a unique violation on po_number', () => {
    expect(isPoNumberTaken(unique(['po_number']))).toBe(true);
    expect(isPoNumberTaken(unique('purchase_orders_po_number_key'))).toBe(true);
    expect(isPoNumberTaken(unique(['id']))).toBe(false);
    expect(isPoNumberTaken(unique(undefined))).toBe(false);
    expect(isPoNumberTaken(new Error('x'))).toBe(false);
  });
});
