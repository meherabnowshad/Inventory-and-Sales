import {
  BadRequestException,
  ConflictException,
  HttpException,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

// Nest does not log 4xx answers, so a refusal that comes from the database is logged here before it is translated
const logger = new Logger('PurchaseOrders');

// What the purchase order triggers (migrations 20261215 to 20261218) say when they refuse a change
const NOT_EDITABLE_TEXT = /can only be changed while the order is DRAFT/;
const BAD_STATUS_TEXT = /Invalid purchase order status change: (\w+) -> (\w+)/;
const STOCK_QUANTITY_TOO_LARGE = {
  code: 'STOCK_QUANTITY_TOO_LARGE',
  message: 'Receiving this order would make the stock of a product larger than the system can hold',
};

export const notEditable = (): ConflictException =>
  new ConflictException({
    code: 'PURCHASE_ORDER_NOT_EDITABLE',
    message: 'Only Draft purchase orders can be edited',
  });

export const busy = (): ServiceUnavailableException =>
  new ServiceUnavailableException({
    code: 'PURCHASE_ORDER_BUSY',
    message: 'The purchase order is busy because another change is in progress. Try again',
  });

// Prisma gives a trigger error on a normal write as a plain "unknown request" error with the PostgreSQL code in its text.
// A failed raw query ($queryRaw: row lock, PO number function) is a P2010 error with the code in meta
const databaseText = (e: unknown): { sqlState: string; text: string } | null => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2010') {
    const sqlState = String(e.meta?.code ?? '');
    return sqlState ? { sqlState, text: String(e.meta?.message ?? '') } : null;
  }
  if (!(e instanceof Prisma.PrismaClientUnknownRequestError)) return null;
  const sqlState = /code: "(\w{5})"/.exec(e.message)?.[1];
  if (!sqlState) return null;
  return { sqlState, text: /message: "([^"]*)"/.exec(e.message)?.[1] ?? '' };
};

// A unique violation on the PO number: the sequence handed out a number someone stored by hand
export const isPoNumberTaken = (e: unknown): boolean =>
  e instanceof Prisma.PrismaClientKnownRequestError &&
  e.code === 'P2002' &&
  String(e.meta?.target ?? '').includes('po_number');

// Turns a database refusal into the 4xx/503 answer the API promises, so the client never sees a 500 for it.
// Anything it does not know is returned unchanged for Nest to log as a real error
export function translatePurchaseOrderError(e: unknown): unknown {
  if (e instanceof HttpException) return e;

  const db = databaseText(e);
  if (db?.sqlState === '23514') {
    if (NOT_EDITABLE_TEXT.test(db.text)) return notEditable();
    const move = BAD_STATUS_TEXT.exec(db.text);
    if (move) {
      const [, from, to] = move;
      return new ConflictException({
        code: 'INVALID_TRANSITION',
        message: `Cannot transition purchase order from ${from} to ${to}`,
        from,
        to,
      });
    }
    logger.error(`Check violation 23514 not mapped to a clear message: ${db.text}`);
    return new ConflictException({
      code: 'PURCHASE_ORDER_RULE_VIOLATION',
      message: 'The purchase order rules do not allow this change',
    });
  }
  // Deadlock, or Prisma gave up waiting for a lock (P2028) or hit a write conflict (P2034): retry later
  if (
    db?.sqlState === '40P01' ||
    (e instanceof Prisma.PrismaClientKnownRequestError &&
      (e.code === 'P2028' || e.code === 'P2034'))
  ) {
    logger.warn(
      `Purchase order change refused, busy: ${db?.sqlState ?? (e as Prisma.PrismaClientKnownRequestError).code}`,
    );
    return busy();
  }
  // A supplier, product or user deleted between the check and the save
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
    logger.error(`Foreign key failed on a purchase order save: ${JSON.stringify(e.meta ?? {})}`);
    return new BadRequestException({
      code: 'REFERENCE_NOT_FOUND',
      message: 'A supplier, product or user on this purchase order no longer exists',
    });
  }
  return e;
}

export function translateReceiveError(e: unknown): unknown {
  const db = databaseText(e);
  if (
    db?.sqlState === '22003' ||
    (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2020')
  ) {
    return new UnprocessableEntityException(STOCK_QUANTITY_TOO_LARGE);
  }
  return translatePurchaseOrderError(e);
}

// FR-PO-06: receiving a received order has its own code; Draft and Cancelled stay INVALID_TRANSITION
export const alreadyReceived = (): ConflictException =>
  new ConflictException({
    code: 'ALREADY_RECEIVED',
    message: 'This purchase order has already been received',
  });

export const noLines = (): UnprocessableEntityException =>
  new UnprocessableEntityException({
    code: 'PURCHASE_ORDER_HAS_NO_LINES',
    message: 'A purchase order needs at least one line before it can be ordered',
  });
