import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_TRANSITIONS,
  allowedNextStatuses,
  assertTransition,
  canTransition,
  isFinalStatus,
  PURCHASE_ORDER_STATUSES,
} from './purchase-order-status';

describe('purchase order status rules', () => {
  const allowedPairs = [
    ['DRAFT', 'ORDERED'],
    ['DRAFT', 'CANCELLED'],
    ['ORDERED', 'RECEIVED'],
    ['ORDERED', 'CANCELLED'],
  ] as const;

  it('checks every status pair against the allowed transition list', () => {
    for (const from of PURCHASE_ORDER_STATUSES) {
      for (const to of PURCHASE_ORDER_STATUSES) {
        const expected = allowedPairs.some(
          ([allowedFrom, allowedTo]) => allowedFrom === from && allowedTo === to,
        );
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(expected);
      }
    }
  });

  it('marks RECEIVED and CANCELLED as final', () => {
    expect(isFinalStatus('DRAFT')).toBe(false);
    expect(isFinalStatus('ORDERED')).toBe(false);
    expect(isFinalStatus('RECEIVED')).toBe(true);
    expect(isFinalStatus('CANCELLED')).toBe(true);
  });

  it('returns the allowed next statuses for each status', () => {
    expect(allowedNextStatuses('DRAFT')).toEqual(['ORDERED', 'CANCELLED']);
    expect(allowedNextStatuses('ORDERED')).toEqual(['RECEIVED', 'CANCELLED']);
    expect(allowedNextStatuses('RECEIVED')).toEqual([]);
    expect(allowedNextStatuses('CANCELLED')).toEqual([]);
    expect(ALLOWED_TRANSITIONS).toEqual({
      DRAFT: ['ORDERED', 'CANCELLED'],
      ORDERED: ['RECEIVED', 'CANCELLED'],
      RECEIVED: [],
      CANCELLED: [],
    });
  });

  it.each(['UNKNOWN', '', 'draft'])('treats unknown status %j as invalid', (status) => {
    expect(isFinalStatus(status)).toBe(false);
    expect(canTransition(status, 'ORDERED')).toBe(false);
    expect(canTransition('DRAFT', status)).toBe(false);
    expect(allowedNextStatuses(status)).toEqual([]);
    expect(() => assertTransition(status, 'ORDERED')).toThrow(ConflictException);
  });

  it('throws the exact 409 response for an invalid transition', () => {
    let error: unknown;
    try {
      assertTransition('RECEIVED', 'DRAFT');
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(ConflictException);
    if (!(error instanceof ConflictException)) {
      throw new Error('Expected assertTransition to throw a ConflictException');
    }
    expect(error.getStatus()).toBe(409);
    expect(error.getResponse()).not.toMatchObject({ code: 'INVALID_PO_TRANSITION' });
    expect(error.getResponse()).toEqual({
      code: 'INVALID_TRANSITION',
      message: 'Cannot transition purchase order from RECEIVED to DRAFT',
      from: 'RECEIVED',
      to: 'DRAFT',
      allowed: [],
    });
  });
});
