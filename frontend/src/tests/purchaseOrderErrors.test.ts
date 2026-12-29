import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { parsePurchaseOrderIssue } from '../utils/purchaseOrderErrors';

// IMS-20: the answers below are the real bodies of the IMS-19 API (Nest validation and business errors)

function httpError(status: number, data: unknown): AxiosError {
  const error = new AxiosError('request failed');
  error.response = { status, data } as AxiosError['response'];
  return error;
}

describe('parsePurchaseOrderIssue', () => {
  it('says the server could not be reached when there is no response', () => {
    const issue = parsePurchaseOrderIssue(new AxiosError('Network Error'));
    expect(issue.message).toBe('Could not reach the server. Check your connection and try again.');
    expect(issue.reload).toBeUndefined();
  });

  it('403 says the user has no permission', () => {
    const issue = parsePurchaseOrderIssue(
      httpError(403, { code: 'FORBIDDEN_ROLE', message: 'Forbidden resource' }),
    );
    expect(issue.message).toBe("You don't have permission to do this.");
  });

  it('404 marks the order as not found', () => {
    const issue = parsePurchaseOrderIssue(httpError(404, { message: 'Not Found' }));
    expect(issue.notFound).toBe(true);
    expect(issue.message).toBe('This purchase order was not found.');
  });

  it.each([
    ['PURCHASE_ORDER_NOT_EDITABLE', 'Only Draft purchase orders can be edited'],
    ['INVALID_TRANSITION', 'Cannot transition purchase order from CANCELLED to ORDERED'],
  ])('409 %s shows the server message and asks the page to reload the order', (code, message) => {
    const issue = parsePurchaseOrderIssue(httpError(409, { code, message }));
    expect(issue.message).toBe(message);
    expect(issue.reload).toBe(true);
  });

  it('503 PURCHASE_ORDER_BUSY shows the server message', () => {
    const message = 'The purchase order is busy because another change is in progress. Try again';
    const issue = parsePurchaseOrderIssue(httpError(503, { code: 'PURCHASE_ORDER_BUSY', message }));
    expect(issue.message).toBe(message);
  });

  it('422 SUPPLIER_INACTIVE shows the message on the page and next to the supplier', () => {
    const message = 'The supplier is inactive. Choose an active supplier before ordering';
    const issue = parsePurchaseOrderIssue(httpError(422, { code: 'SUPPLIER_INACTIVE', message }));
    expect(issue.message).toBe(message);
    expect(issue.fieldErrors.supplierId).toBe(message);
  });

  it.each([
    [
      'PRODUCT_INACTIVE',
      'Product MS-OP720 is inactive. Remove it from the purchase order before ordering',
    ],
    [
      'PURCHASE_ORDER_HAS_NO_LINES',
      'A purchase order needs at least one line before it can be ordered',
    ],
  ])('422 %s shows the server message', (code, message) => {
    const issue = parsePurchaseOrderIssue(httpError(422, { code, message }));
    expect(issue.message).toBe(message);
    expect(issue.fieldErrors).toEqual({});
  });

  it('400 validation puts each "lines.N.field" text next to that line and field', () => {
    const issue = parsePurchaseOrderIssue(
      httpError(400, {
        message: [
          'lines.1.unitCost must be greater than 0',
          'lines.1.quantity must be at least 1',
          'lines.12.productId must be a whole number from 1',
        ],
        error: 'Bad Request',
        statusCode: 400,
      }),
    );
    expect(issue.lineErrors[1]).toEqual({
      unitCost: 'Unit cost must be greater than 0.',
      quantity: 'Quantity must be at least 1.',
    });
    expect(issue.lineErrors[12]).toEqual({ productId: 'Product must be a whole number from 1.' });
    expect(issue.message).toBeUndefined();
  });

  it('400 validation keeps only the first text for the same field', () => {
    const issue = parsePurchaseOrderIssue(
      httpError(400, {
        message: [
          'lines.0.unitCost must be a number with at most 2 decimals',
          'lines.0.unitCost must be greater than 0',
        ],
      }),
    );
    expect(issue.lineErrors[0].unitCost).toBe(
      'Unit cost must be a number with at most 2 decimals.',
    );
  });

  it('400 validation puts supplier and date texts next to those fields', () => {
    const issue = parsePurchaseOrderIssue(
      httpError(400, {
        message: [
          'supplierId must be a whole number from 1',
          'orderDate must be a date like 2026-12-28',
        ],
      }),
    );
    expect(issue.fieldErrors).toEqual({
      supplierId: 'Supplier must be a whole number from 1.',
      orderDate: 'Order date must be a date like 2026-12-28.',
    });
  });

  it('400 "expectedDate cannot be before orderDate" is shown next to the expected date', () => {
    const issue = parsePurchaseOrderIssue(
      httpError(400, { message: 'expectedDate cannot be before orderDate' }),
    );
    expect(issue.fieldErrors.expectedDate).toBe('Expected date cannot be before the order date.');
  });

  it('400 texts without a field go to the page message', () => {
    const issue = parsePurchaseOrderIssue(
      httpError(400, { message: ['A purchase order needs at least one line'] }),
    );
    expect(issue.message).toBe('A purchase order needs at least one line');
    expect(issue.fieldErrors).toEqual({});
    expect(issue.lineErrors).toEqual({});
  });

  it.each([
    [
      {
        code: 'DUPLICATE_PRODUCT',
        message: 'Product 3 is on this purchase order more than once. Use one line per product',
      },
      'Product 3 is on this purchase order more than once. Use one line per product',
    ],
    [
      { code: 'PRODUCT_NOT_FOUND', message: 'Product 99 does not exist' },
      'Product 99 does not exist',
    ],
    [
      { code: 'SUPPLIER_NOT_FOUND', message: 'Supplier 99 does not exist' },
      'Supplier 99 does not exist',
    ],
    [
      {
        message: 'The order total is too large. Remove a line or lower a quantity or a unit cost',
        error: 'Bad Request',
        statusCode: 400,
      },
      'The order total is too large. Remove a line or lower a quantity or a unit cost',
    ],
  ])('400 business answer %#: shows the server message', (body, expected) => {
    expect(parsePurchaseOrderIssue(httpError(400, body)).message).toBe(expected);
  });

  it('any other answer gets a plain message, and a non-HTTP error too', () => {
    const plain = 'Something went wrong. Please try again.';
    expect(
      parsePurchaseOrderIssue(httpError(500, { message: 'Internal server error' })).message,
    ).toBe(plain);
    expect(parsePurchaseOrderIssue(new Error('boom')).message).toBe(plain);
    expect(parsePurchaseOrderIssue(undefined).message).toBe(plain);
  });
});
