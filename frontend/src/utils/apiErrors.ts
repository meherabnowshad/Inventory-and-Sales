import axios from 'axios';
import type { ProductWarning } from '../services/products';

export const PRODUCT_SAVE_NETWORK_ERROR =
  'Could not reach the server. Check your connection and try again.';
const PRODUCT_SAVE_FALLBACK_ERROR = 'Could not save the product. Please try again.';

export type ProductApiIssue =
  | {
      kind: 'field-errors';
      fieldErrors: Record<string, string>;
      message?: string;
      code?: string;
    }
  | { kind: 'warning'; warning: ProductWarning }
  | { kind: 'message'; message: string };

type ApiRecord = Record<string, unknown>;

export const PRODUCT_VALIDATION_MESSAGES = {
  sku: {
    required: 'SKU is required.',
    maxLength: 'SKU must be 40 characters or fewer.',
    api: {
      'sku must be a string': 'SKU must be text.',
      'sku should not be empty': 'SKU is required.',
      'sku must be shorter than or equal to 40 characters': 'SKU must be 40 characters or fewer.',
    },
  },
  name: {
    required: 'Product name is required.',
    maxLength: 'Product name must be 120 characters or fewer.',
    api: {
      'name must be a string': 'Product name must be text.',
      'name should not be empty': 'Product name is required.',
      'name must be shorter than or equal to 120 characters':
        'Product name must be 120 characters or fewer.',
    },
  },
  categoryId: {
    required: 'Category is required.',
    integer: 'Category must be a whole number.',
    min: 'Category must be at least 1.',
    max: 'Category value is too large.',
    api: {
      'categoryId must be an integer number': 'Category is required.',
      'categoryId must not be less than 1': 'Category must be at least 1.',
      'categoryId must not be greater than 2147483647': 'Category value is too large.',
    },
  },
  purchasePrice: {
    number: 'Purchase price must be a number with up to 2 decimals.',
    range: 'Purchase price must be between 0 and 9,999,999.99.',
    api: {
      'purchasePrice must be a number conforming to the specified constraints':
        'Purchase price must be a number with up to 2 decimals.',
      'purchasePrice must not be less than 0': 'Purchase price must be between 0 and 9,999,999.99.',
      'purchasePrice must not be greater than 9999999.99':
        'Purchase price must be between 0 and 9,999,999.99.',
    },
  },
  sellingPrice: {
    number: 'Selling price must be a number with up to 2 decimals.',
    range: 'Selling price must be between 0 and 9,999,999.99.',
    api: {
      'sellingPrice must be a number conforming to the specified constraints':
        'Selling price must be a number with up to 2 decimals.',
      'sellingPrice must not be less than 0': 'Selling price must be between 0 and 9,999,999.99.',
      'sellingPrice must not be greater than 9999999.99':
        'Selling price must be between 0 and 9,999,999.99.',
    },
  },
  minStock: {
    integer: 'Minimum stock must be a whole number, 0 or more.',
    max: 'Minimum stock must be 2,147,483,647 or less.',
    api: {
      'minStock must be an integer number': 'Minimum stock must be a whole number, 0 or more.',
      'minStock must not be less than 0': 'Minimum stock must be a whole number, 0 or more.',
      'minStock must not be greater than 2147483647':
        'Minimum stock must be 2,147,483,647 or less.',
    },
  },
  isActive: {
    api: {
      'isActive must be a boolean value': 'Product status must be active or inactive.',
    },
  },
} as const;

type ProductField = keyof typeof PRODUCT_VALIDATION_MESSAGES;

function asRecord(value: unknown): ApiRecord | undefined {
  return typeof value === 'object' && value !== null ? (value as ApiRecord) : undefined;
}

function fieldFromMessage(message: string): ProductField | undefined {
  const firstWord = message.trimStart().split(/\s+/, 1)[0];
  return firstWord in PRODUCT_VALIDATION_MESSAGES ? (firstWord as ProductField) : undefined;
}

function friendlyFieldMessage(field: ProductField, message: string): string {
  const fieldMessages: Readonly<Record<string, string>> = PRODUCT_VALIDATION_MESSAGES[field].api;
  return fieldMessages[message] ?? message;
}

function warningFrom(value: unknown): ProductWarning | undefined {
  const warning = asRecord(value);
  if (warning?.code !== 'SELLING_BELOW_PURCHASE') return undefined;
  return {
    code: 'SELLING_BELOW_PURCHASE',
    message:
      typeof warning.message === 'string'
        ? warning.message
        : 'Selling price is below purchase price',
  };
}

export function parseProductApiIssue(error: unknown): ProductApiIssue {
  if (axios.isAxiosError(error) && !error.response) {
    return { kind: 'message', message: PRODUCT_SAVE_NETWORK_ERROR };
  }

  const root = asRecord(error);
  const response = asRecord(root?.response);
  const payload = asRecord(response?.data) ?? asRecord(root?.data) ?? root;
  const code = typeof payload?.code === 'string' ? payload.code : undefined;
  const status = typeof response?.status === 'number' ? response.status : undefined;

  const warnings = Array.isArray(payload?.warnings) ? payload.warnings : [];
  const warning =
    warningFrom(payload) ??
    warnings
      .map(warningFrom)
      .find((candidate): candidate is ProductWarning => candidate !== undefined);
  if (warning || code === 'SELLING_BELOW_PURCHASE') {
    return {
      kind: 'warning',
      warning: warning ?? {
        code: 'SELLING_BELOW_PURCHASE',
        message:
          typeof payload?.message === 'string'
            ? payload.message
            : 'Selling price is below purchase price',
      },
    };
  }

  if (code === 'FORBIDDEN_ROLE' || status === 403) {
    return { kind: 'message', message: "You don't have permission to do this." };
  }
  if (status === 404) {
    return { kind: 'message', message: 'This product no longer exists. Return to inventory.' };
  }

  const rawMessage = payload?.message;
  const messages = Array.isArray(rawMessage)
    ? rawMessage.filter((message): message is string => typeof message === 'string')
    : typeof rawMessage === 'string'
      ? [rawMessage]
      : [];
  const field = typeof payload?.field === 'string' ? payload.field : undefined;
  const codeField =
    code === 'SKU_TAKEN' || code === 'SKU_LOCKED'
      ? 'sku'
      : code === 'CATEGORY_INACTIVE' || code === 'CATEGORY_NOT_FOUND'
        ? 'categoryId'
        : undefined;

  if (codeField) {
    const fieldMessage =
      code === 'SKU_LOCKED'
        ? "SKU can't be changed after stock has moved."
        : code === 'CATEGORY_INACTIVE'
          ? 'This category is inactive. Choose an active category to save.'
          : (messages[0] ?? (typeof payload?.message === 'string' ? payload.message : code));
    return {
      kind: 'field-errors',
      fieldErrors: {
        [field ?? codeField]: fieldMessage,
      },
      code: code ?? codeField,
    };
  }

  const fieldErrors: Record<string, string> = {};
  const generalMessages: string[] = [];
  for (const message of messages) {
    const messageField = fieldFromMessage(message);
    if (messageField) {
      fieldErrors[messageField] =
        fieldErrors[messageField] ?? friendlyFieldMessage(messageField, message);
    } else {
      generalMessages.push(message);
    }
  }
  if (Object.keys(fieldErrors).length > 0) {
    const message = generalMessages.join(' ');
    return {
      kind: 'field-errors',
      fieldErrors,
      ...(message ? { message } : {}),
    };
  }
  if (generalMessages.length > 0 && (status === 400 || status === 409)) {
    return { kind: 'message', message: generalMessages.join(' ') };
  }

  return { kind: 'message', message: PRODUCT_SAVE_FALLBACK_ERROR };
}
