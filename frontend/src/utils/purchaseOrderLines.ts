import {
  MAX_QUANTITY,
  MAX_TOTAL_CENTS,
  lineTotalCents,
  parseQuantity,
  parseUnitCostCents,
  sumCents,
} from './purchaseOrderMoney';
import type { PickerOption } from '../components/purchase-orders/SearchPicker';

// IMS-20: the line rules of the purchase order screen. They are the ones of the IMS-19 API
// (PurchaseOrderLineDto), checked first so the user sees the problem next to the field.
// Used by PurchaseOrderLinesEditor (to show errors) and PurchaseOrderPage (before it saves)

export const MAX_LINES = 200; // same limit as the IMS-19 API

// One row as the user types it. quantity and unitCost stay text until they are checked
export interface LineDraft {
  key: string; // identifies the row in React, it is not sent to the server
  product: PickerOption | null;
  quantity: string;
  unitCost: string;
}

export interface LineErrors {
  productId?: string;
  quantity?: string;
  unitCost?: string;
}

export interface LinesValidation {
  errors: Record<number, LineErrors>; // by row position, first row = 0
  totalCents: bigint; // total of the rows that have a valid quantity and cost
  totalError?: string;
}

let nextKey = 0;
export function newLineDraft(): LineDraft {
  nextKey += 1;
  return { key: `line-${nextKey}`, product: null, quantity: '', unitCost: '' };
}

const PRODUCT_MESSAGE = 'Choose a product.';
const DUPLICATE_MESSAGE = 'This product is already on the order.';
const QUANTITY_MESSAGE = 'Quantity must be a whole number, 1 or more.';
const QUANTITY_TOO_BIG_MESSAGE = 'Quantity must be 2,147,483,647 or less.';
const COST_MESSAGE = 'Unit cost must be above 0, with up to 2 decimals.';
const COST_TOO_BIG_MESSAGE = 'Unit cost must be 9,999,999.99 or less.';
const TOTAL_MESSAGE = 'The order total is too large. Lower a quantity or a unit cost.';
const MONEY_TEXT = /^\d+(\.\d{1,2})?$/;
const WHOLE_TEXT = /^\d+$/;

// Pure check of all rows. Used by the editor to show errors and by the page before it saves
export function validateLines(lines: LineDraft[]): LinesValidation {
  const errors: Record<number, LineErrors> = {};
  const seenProducts = new Set<number>();
  const totals: bigint[] = [];

  lines.forEach((line, index) => {
    const found: LineErrors = {};

    if (!line.product) found.productId = PRODUCT_MESSAGE;
    else if (seenProducts.has(line.product.id)) found.productId = DUPLICATE_MESSAGE;
    else seenProducts.add(line.product.id);

    const quantity = parseQuantity(line.quantity);
    if (quantity === null) {
      // A whole number that still fails is either 0 or above the limit
      const rawQuantity = line.quantity.trim();
      const overLimit = WHOLE_TEXT.test(rawQuantity) && Number(rawQuantity) > MAX_QUANTITY;
      found.quantity = overLimit ? QUANTITY_TOO_BIG_MESSAGE : QUANTITY_MESSAGE;
    }

    const rawCost = line.unitCost.trim();
    const cost = parseUnitCostCents(rawCost);
    if (cost === null) {
      // Well-formed money that still fails is either 0 (no digit 1-9) or above the limit
      const overLimit = MONEY_TEXT.test(rawCost) && /[1-9]/.test(rawCost);
      found.unitCost = overLimit ? COST_TOO_BIG_MESSAGE : COST_MESSAGE;
    }

    if (quantity !== null && cost !== null) totals.push(lineTotalCents(quantity, cost));
    if (Object.keys(found).length > 0) errors[index] = found;
  });

  const totalCents = sumCents(totals);
  return { errors, totalCents, ...(totalCents > MAX_TOTAL_CENTS && { totalError: TOTAL_MESSAGE }) };
}

// The rows as the API takes them (PurchaseOrderInput.lines). Call it only after validateLines found no error
export function toLineInputs(
  lines: LineDraft[],
): { productId: number; quantity: number; unitCost: number }[] {
  return lines.map((line) => {
    if (!line.product)
      throw new Error('A line has no product. Check the lines before sending them.');
    return {
      productId: line.product.id,
      quantity: Number(line.quantity.trim()),
      unitCost: Number(line.unitCost.trim()),
    };
  });
}
