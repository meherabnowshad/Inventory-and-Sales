import axios from 'axios';

// IMS-20: turns an error from the IMS-19 purchase order API into text for the screen.
// Used by PurchaseOrderPage for load, save, order and cancel. The answers it reads are listed in purchase-order-errors.ts
// and purchase-orders.service.ts of the backend

export interface LineFieldErrors {
  productId?: string;
  quantity?: string;
  unitCost?: string;
}

export interface PurchaseOrderIssue {
  // Next to the header fields, by field name
  fieldErrors: { supplierId?: string; orderDate?: string; expectedDate?: string };
  // Next to a line field, by the line's position in the list (first line = 0)
  lineErrors: Record<number, LineFieldErrors>;
  // Banner at the top of the page
  message?: string;
  // 404: the order does not exist (or the id is not valid)
  notFound?: boolean;
  // 409: the order changed under the user, so the page should load it again
  reload?: boolean;
}

const NETWORK_MESSAGE = 'Could not reach the server. Check your connection and try again.';
const FALLBACK_MESSAGE = 'Something went wrong. Please try again.';

const LABELS = {
  supplierId: 'Supplier',
  orderDate: 'Order date',
  expectedDate: 'Expected date',
  productId: 'Product',
  quantity: 'Quantity',
  unitCost: 'Unit cost',
} as const;

type Field = keyof typeof LABELS;

const LINE_TEXT = /^lines\.(\d+)\.(productId|quantity|unitCost) /;
const HEADER_TEXT = /^(supplierId|orderDate|expectedDate) /;

// "unitCost must be greater than 0" -> "Unit cost must be greater than 0."
function friendly(field: Field, text: string): string {
  const sentence = `${LABELS[field]}${text.slice(field.length)}`;
  return sentence.endsWith('.') ? sentence : `${sentence}.`;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

export function parsePurchaseOrderIssue(error: unknown): PurchaseOrderIssue {
  const issue: PurchaseOrderIssue = { fieldErrors: {}, lineErrors: {} };

  if (!axios.isAxiosError(error)) return { ...issue, message: FALLBACK_MESSAGE };
  if (!error.response) return { ...issue, message: NETWORK_MESSAGE };

  const { status } = error.response;
  const body = asRecord(error.response.data);
  const code = typeof body.code === 'string' ? body.code : undefined;
  const serverMessage = typeof body.message === 'string' ? body.message : undefined;

  if (status === 403 || code === 'FORBIDDEN_ROLE') {
    return { ...issue, message: "You don't have permission to do this." };
  }
  if (status === 404) {
    return { ...issue, notFound: true, message: 'This purchase order was not found.' };
  }
  // The order is not in the status the screen thought: show why and load the real status
  if (status === 409) {
    return { ...issue, message: serverMessage ?? FALLBACK_MESSAGE, reload: true };
  }
  if (status === 503) {
    return { ...issue, message: serverMessage ?? FALLBACK_MESSAGE };
  }
  if (status === 422) {
    if (code === 'SUPPLIER_INACTIVE' && serverMessage) issue.fieldErrors.supplierId = serverMessage;
    return { ...issue, message: serverMessage ?? FALLBACK_MESSAGE };
  }

  if (status === 400) {
    // Nest validation sends a list of texts; business refusals send one text
    const texts = Array.isArray(body.message)
      ? body.message.filter((text): text is string => typeof text === 'string')
      : serverMessage
        ? [serverMessage]
        : [];
    const general: string[] = [];
    for (const text of texts) {
      const line = LINE_TEXT.exec(text);
      if (line) {
        const index = Number(line[1]);
        const field = line[2] as keyof LineFieldErrors;
        const errors = (issue.lineErrors[index] ??= {});
        errors[field] ??= friendly(field, text.replace(/^lines\.\d+\./, ''));
        continue;
      }
      if (text === 'expectedDate cannot be before orderDate') {
        issue.fieldErrors.expectedDate ??= 'Expected date cannot be before the order date.';
        continue;
      }
      const header = HEADER_TEXT.exec(text);
      if (header) {
        const field = header[1] as keyof PurchaseOrderIssue['fieldErrors'];
        issue.fieldErrors[field] ??= friendly(field, text);
        continue;
      }
      general.push(text);
    }
    if (general.length > 0) issue.message = general.join(' ');
    if (
      issue.message ||
      Object.keys(issue.fieldErrors).length ||
      Object.keys(issue.lineErrors).length
    ) {
      return issue;
    }
  }

  return { ...issue, message: FALLBACK_MESSAGE };
}
