import type { ProductWarning } from '../services/products';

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

const PRODUCT_FIELDS = new Set([
  'sku',
  'name',
  'categoryId',
  'purchasePrice',
  'sellingPrice',
  'minStock',
  'isActive',
]);

function asRecord(value: unknown): ApiRecord | undefined {
  return typeof value === 'object' && value !== null ? (value as ApiRecord) : undefined;
}

function fieldFromMessage(message: string): string | undefined {
  const firstWord = message.trimStart().split(/\s+/, 1)[0];
  return PRODUCT_FIELDS.has(firstWord) ? firstWord : undefined;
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
      fieldErrors[messageField] = fieldErrors[messageField] ?? message;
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
  if (generalMessages.length > 0) {
    return { kind: 'message', message: generalMessages.join(' ') };
  }

  const errorMessage = typeof root?.message === 'string' ? root.message : undefined;
  return {
    kind: 'message',
    message: errorMessage || 'Could not save the product. Please try again.',
  };
}
