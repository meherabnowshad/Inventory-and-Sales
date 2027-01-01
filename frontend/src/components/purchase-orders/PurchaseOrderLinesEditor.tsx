import { useMemo } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { listProducts } from '../../services/products';
import {
  MAX_TOTAL_CENTS,
  formatBdt,
  lineTotalCents,
  parseQuantity,
  parseUnitCostCents,
} from '../../utils/purchaseOrderMoney';
import { MAX_LINES, newLineDraft, validateLines } from '../../utils/purchaseOrderLines';
import type { LineDraft, LineErrors } from '../../utils/purchaseOrderLines';
import { SearchPicker } from './SearchPicker';
import type { PickerOption } from './SearchPicker';

// IMS-20: the line editor of the purchase order screen (PurchaseOrderPage). Rows are checked with
// validateLines (utils/purchaseOrderLines.ts), the same rules as the IMS-19 API

// Active products only, 10 at a time: the user narrows the list by typing (name or SKU)
async function searchProducts(term: string): Promise<PickerOption[]> {
  const response = await listProducts({
    q: term || undefined,
    status: 'active',
    page: 1,
    pageSize: 10,
  });
  return response.items.map((product) => ({
    id: product.id,
    label: product.name,
    detail: product.sku,
  }));
}

interface PurchaseOrderLinesEditorProps {
  lines: LineDraft[];
  onChange: (lines: LineDraft[]) => void;
  // Show the errors of empty fields too. The page turns this on after the user tries to Save
  showAllErrors?: boolean;
  // Errors the server sent back, by row position (from parsePurchaseOrderIssue)
  serverErrors?: Record<number, LineErrors>;
  disabled?: boolean; // a request is running
  readOnly?: boolean; // Ordered, Received or Cancelled: show the lines, allow no change
}

const inputClass =
  'w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-800 disabled:bg-zinc-100 disabled:text-zinc-500';

export function PurchaseOrderLinesEditor({
  lines,
  onChange,
  showAllErrors = false,
  serverErrors,
  disabled = false,
  readOnly = false,
}: PurchaseOrderLinesEditorProps) {
  const validation = useMemo(() => validateLines(lines), [lines]);
  const locked = disabled || readOnly;

  const update = (key: string, change: Partial<LineDraft>) =>
    onChange(lines.map((line) => (line.key === key ? { ...line, ...change } : line)));

  // A problem is shown when the user typed something wrong, when a product is chosen twice, or after
  // Save was tried. An untouched empty field is not flagged yet
  const errorFor = (index: number, field: keyof LineErrors): string | undefined => {
    const line = lines[index];
    const local = validation.errors[index]?.[field];
    const touched =
      field === 'productId'
        ? line.product !== null
        : (field === 'quantity' ? line.quantity : line.unitCost).trim() !== '';
    return (
      (local && (showAllErrors || touched) ? local : undefined) ?? serverErrors?.[index]?.[field]
    );
  };

  const lineTotalText = (line: LineDraft): string => {
    const quantity = parseQuantity(line.quantity);
    const cost = parseUnitCostCents(line.unitCost);
    if (quantity === null || cost === null) return '-';
    const total = lineTotalCents(quantity, cost);
    return total > MAX_TOTAL_CENTS ? '-' : formatBdt(total);
  };

  return (
    <div className="space-y-3">
      {lines.map((line, index) => {
        const n = index + 1;
        const quantityError = errorFor(index, 'quantity');
        const costError = errorFor(index, 'unitCost');
        return (
          <div
            key={line.key}
            role="group"
            aria-label={`Line ${n}`}
            className="grid gap-3 rounded-lg border border-zinc-200 p-3 md:grid-cols-[minmax(0,2fr)_7.5rem_7.5rem_8rem_auto] md:items-start"
          >
            <SearchPicker
              id={`${line.key}-product`}
              label="Product"
              placeholder="Search by name or SKU"
              value={line.product}
              onChange={(product) => update(line.key, { product })}
              search={searchProducts}
              error={errorFor(index, 'productId')}
              disabled={locked}
            />
            <div className="space-y-1">
              <label
                htmlFor={`${line.key}-quantity`}
                className="text-sm font-semibold text-zinc-800"
              >
                Quantity
              </label>
              <input
                id={`${line.key}-quantity`}
                type="text"
                inputMode="numeric"
                maxLength={10}
                value={line.quantity}
                onChange={(event) => update(line.key, { quantity: event.target.value })}
                aria-invalid={Boolean(quantityError)}
                disabled={locked}
                className={inputClass}
              />
              {quantityError && (
                <p role="alert" className="text-xs text-rose-700">
                  {quantityError}
                </p>
              )}
            </div>
            <div className="space-y-1">
              <label htmlFor={`${line.key}-cost`} className="text-sm font-semibold text-zinc-800">
                Unit cost
              </label>
              <input
                id={`${line.key}-cost`}
                type="text"
                inputMode="decimal"
                maxLength={12}
                value={line.unitCost}
                onChange={(event) => update(line.key, { unitCost: event.target.value })}
                aria-invalid={Boolean(costError)}
                disabled={locked}
                className={inputClass}
              />
              {costError && (
                <p role="alert" className="text-xs text-rose-700">
                  {costError}
                </p>
              )}
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-zinc-800">Line total</p>
              <p className="flex h-9 items-center text-sm text-zinc-900">{lineTotalText(line)}</p>
            </div>
            {!readOnly && (
              <div className="md:pt-6">
                <button
                  type="button"
                  onClick={() => onChange(lines.filter((other) => other.key !== line.key))}
                  disabled={disabled || lines.length === 1}
                  title={lines.length === 1 ? 'An order needs at least one line.' : undefined}
                  aria-label={`Remove line ${n}`}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-300 text-zinc-600 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        );
      })}

      <div className="flex flex-wrap items-center justify-between gap-3">
        {!readOnly ? (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onChange([...lines, newLineDraft()])}
              disabled={disabled || lines.length >= MAX_LINES}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-700 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Add line
            </button>
            {lines.length >= MAX_LINES && (
              <span className="text-xs text-zinc-500">
                An order can have up to {MAX_LINES} lines.
              </span>
            )}
          </div>
        ) : (
          <span />
        )}
        <div
          role="group"
          aria-label="Order total"
          className="flex items-baseline gap-3 text-sm text-zinc-700"
        >
          <span className="font-semibold">Order total</span>
          <span className="text-lg font-bold text-zinc-900">
            {validation.totalError ? '-' : formatBdt(validation.totalCents)}
          </span>
        </div>
      </div>
      {validation.totalError && (
        <p role="alert" className="text-sm text-rose-700">
          {validation.totalError}
        </p>
      )}
    </div>
  );
}
