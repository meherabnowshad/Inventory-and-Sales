import { describe, expect, it } from 'vitest';
import { parseProductApiIssue, PRODUCT_SAVE_NETWORK_ERROR } from '../utils/apiErrors';

const PRODUCT_SAVE_FALLBACK_ERROR = 'Could not save the product. Please try again.';

describe('parseProductApiIssue', () => {
  it('shows the network message for Axios errors without a response', () => {
    expect(
      parseProductApiIssue({
        isAxiosError: true,
        code: 'ERR_NETWORK',
        message: 'Network Error',
      }),
    ).toEqual({ kind: 'message', message: PRODUCT_SAVE_NETWORK_ERROR });
  });

  it('shows the network message for Axios timeouts without a response', () => {
    expect(
      parseProductApiIssue({
        isAxiosError: true,
        code: 'ECONNABORTED',
        message: 'timeout of 5000ms exceeded',
      }),
    ).toEqual({ kind: 'message', message: PRODUCT_SAVE_NETWORK_ERROR });
  });

  it('does not show raw Axios response errors for a 500', () => {
    expect(
      parseProductApiIssue({
        isAxiosError: true,
        message: 'Request failed with status code 500',
        response: { status: 500, data: {} },
      }),
    ).toEqual({ kind: 'message', message: PRODUCT_SAVE_FALLBACK_ERROR });
  });

  it('shows general API messages for 400 and 409 responses', () => {
    expect(
      parseProductApiIssue({
        response: { status: 400, data: { message: 'Invalid product data' } },
      }),
    ).toEqual({ kind: 'message', message: 'Invalid product data' });
    expect(
      parseProductApiIssue({
        response: { status: 409, data: { message: 'This SKU is already in use.' } },
      }),
    ).toEqual({ kind: 'message', message: 'This SKU is already in use.' });
  });

  it('falls back for a plain Error without exposing its message', () => {
    expect(parseProductApiIssue(new Error('boom'))).toEqual({
      kind: 'message',
      message: PRODUCT_SAVE_FALLBACK_ERROR,
    });
  });

  it('maps SKU_TAKEN to the SKU field', () => {
    expect(
      parseProductApiIssue({
        response: {
          status: 409,
          data: { code: 'SKU_TAKEN', message: 'A product with this SKU already exists' },
        },
      }),
    ).toEqual({
      kind: 'field-errors',
      fieldErrors: { sku: 'A product with this SKU already exists' },
      code: 'SKU_TAKEN',
    });
  });

  it('maps SKU_LOCKED to the SKU field', () => {
    expect(
      parseProductApiIssue({
        response: {
          status: 422,
          data: {
            code: 'SKU_LOCKED',
            message: 'The SKU cannot change once the product has a stock movement',
          },
        },
      }),
    ).toEqual({
      kind: 'field-errors',
      fieldErrors: { sku: "SKU can't be changed after stock has moved." },
      code: 'SKU_LOCKED',
    });
  });

  it('maps CATEGORY_INACTIVE to categoryId', () => {
    expect(
      parseProductApiIssue({
        response: {
          status: 422,
          data: {
            code: 'CATEGORY_INACTIVE',
            field: 'categoryId',
            message: 'Category 8 is inactive',
          },
        },
      }),
    ).toEqual({
      kind: 'field-errors',
      fieldErrors: {
        categoryId: 'This category is inactive. Choose an active category to save.',
      },
      code: 'CATEGORY_INACTIVE',
    });
  });

  it('maps forbidden product writes to the user-facing permission message', () => {
    expect(
      parseProductApiIssue({
        response: { status: 403, data: { code: 'FORBIDDEN_ROLE', message: 'Forbidden' } },
      }),
    ).toEqual({ kind: 'message', message: "You don't have permission to do this." });
  });

  it('maps a missing product response to a clear form-level message', () => {
    expect(
      parseProductApiIssue({
        response: { status: 404, data: { message: 'Product 8 not found' } },
      }),
    ).toEqual({
      kind: 'message',
      message: 'This product no longer exists. Return to inventory.',
    });
  });

  it('parses validation messages returned as an array', () => {
    expect(
      parseProductApiIssue({
        response: {
          status: 400,
          data: { message: ['sku should not be empty', 'categoryId must be an integer number'] },
        },
      }),
    ).toEqual({
      kind: 'field-errors',
      fieldErrors: {
        sku: 'SKU is required.',
        categoryId: 'Category is required.',
      },
    });
  });

  it('parses a validation message returned as a string', () => {
    expect(
      parseProductApiIssue({
        response: { status: 400, data: { message: 'sellingPrice must not be less than 0' } },
      }),
    ).toEqual({
      kind: 'field-errors',
      fieldErrors: { sellingPrice: 'Selling price must be between 0 and 9,999,999.99.' },
    });
  });

  it.each([
    ['sku must be a string', 'sku', 'SKU must be text.'],
    [
      'sku must be shorter than or equal to 40 characters',
      'sku',
      'SKU must be 40 characters or fewer.',
    ],
    ['name must be a string', 'name', 'Product name must be text.'],
    ['name should not be empty', 'name', 'Product name is required.'],
    [
      'name must be shorter than or equal to 120 characters',
      'name',
      'Product name must be 120 characters or fewer.',
    ],
    ['categoryId must not be less than 1', 'categoryId', 'Category must be at least 1.'],
    [
      'categoryId must not be greater than 2147483647',
      'categoryId',
      'Category value is too large.',
    ],
    [
      'purchasePrice must be a number conforming to the specified constraints',
      'purchasePrice',
      'Purchase price must be a number with up to 2 decimals.',
    ],
    [
      'purchasePrice must not be less than 0',
      'purchasePrice',
      'Purchase price must be between 0 and 9,999,999.99.',
    ],
    [
      'purchasePrice must not be greater than 9999999.99',
      'purchasePrice',
      'Purchase price must be between 0 and 9,999,999.99.',
    ],
    [
      'sellingPrice must be a number conforming to the specified constraints',
      'sellingPrice',
      'Selling price must be a number with up to 2 decimals.',
    ],
    [
      'sellingPrice must not be greater than 9999999.99',
      'sellingPrice',
      'Selling price must be between 0 and 9,999,999.99.',
    ],
    [
      'minStock must be an integer number',
      'minStock',
      'Minimum stock must be a whole number, 0 or more.',
    ],
    [
      'minStock must not be less than 0',
      'minStock',
      'Minimum stock must be a whole number, 0 or more.',
    ],
    [
      'minStock must not be greater than 2147483647',
      'minStock',
      'Minimum stock must be 2,147,483,647 or less.',
    ],
    ['isActive must be a boolean value', 'isActive', 'Product status must be active or inactive.'],
  ])('maps "%s" to a friendly API 400 field message', (rawMessage, field, friendlyMessage) => {
    expect(
      parseProductApiIssue({
        response: { status: 400, data: { message: rawMessage } },
      }),
    ).toEqual({
      kind: 'field-errors',
      fieldErrors: { [field]: friendlyMessage },
    });
  });

  it('returns the below-purchase warning from the product warnings payload', () => {
    expect(
      parseProductApiIssue({
        warnings: [
          {
            code: 'SELLING_BELOW_PURCHASE',
            message: 'Selling price is below purchase price',
          },
        ],
      }),
    ).toEqual({
      kind: 'warning',
      warning: {
        code: 'SELLING_BELOW_PURCHASE',
        message: 'Selling price is below purchase price',
      },
    });
  });

  it('returns a general message when there is no field-specific validation', () => {
    expect(
      parseProductApiIssue({
        response: { status: 400, data: { message: 'At least one field must be provided' } },
      }),
    ).toEqual({ kind: 'message', message: 'At least one field must be provided' });
  });

  it('keeps unmatched array messages general while mapping known fields', () => {
    expect(
      parseProductApiIssue({
        response: {
          status: 400,
          data: {
            message: [
              'sku must be longer than 1 characters',
              'At least one field must be provided',
            ],
          },
        },
      }),
    ).toEqual({
      kind: 'field-errors',
      fieldErrors: { sku: 'sku must be longer than 1 characters' },
      message: 'At least one field must be provided',
    });
  });
});
