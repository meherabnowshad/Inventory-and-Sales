import { FormEvent, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { PurchaseOrderLinesEditor } from '../components/purchase-orders/PurchaseOrderLinesEditor';
import { SearchPicker } from '../components/purchase-orders/SearchPicker';
import type { PickerOption } from '../components/purchase-orders/SearchPicker';
import { createPurchaseOrder } from '../services/purchaseOrders';
import { listSuppliers } from '../services/suppliers';
import { newLineDraft, toLineInputs, validateLines } from '../utils/purchaseOrderLines';
import type { LineDraft, LineErrors } from '../utils/purchaseOrderLines';
import { parsePurchaseOrderIssue } from '../utils/purchaseOrderErrors';
import type { PurchaseOrderIssue } from '../utils/purchaseOrderErrors';

// IMS-20: the purchase order entry screen, routes /purchase-orders/new (Administrator and Store Staff only).
// This part creates a Draft with the IMS-19 API and then opens it at /purchase-orders/:id

type HeaderErrors = PurchaseOrderIssue['fieldErrors'];

// Same shape the API accepts: a real calendar day written YYYY-MM-DD (4-digit year, not 0000)
const DATE_ONLY = /^(?!0000)\d{4}-\d{2}-\d{2}$/;

const inputClass =
  'w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-800 disabled:bg-zinc-100 disabled:text-zinc-500';

// Today in the user's own time zone (toISOString would give the UTC day, which can be yesterday or tomorrow)
function todayLocal(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// Active suppliers only, 10 at a time: the user narrows the list by typing (name or phone)
async function searchSuppliers(term: string): Promise<PickerOption[]> {
  const response = await listSuppliers({
    q: term || undefined,
    status: 'active',
    page: 1,
    size: 10,
  });
  return response.items.map((supplier) => ({
    id: supplier.id,
    label: supplier.name,
    detail: supplier.phone,
  }));
}

function checkHeader(
  supplier: PickerOption | null,
  orderDate: string,
  expectedDate: string,
): HeaderErrors {
  const errors: HeaderErrors = {};
  if (!supplier) errors.supplierId = 'Choose a supplier.';
  if (!orderDate) errors.orderDate = 'Choose the order date.';
  else if (!DATE_ONLY.test(orderDate)) errors.orderDate = 'Choose a valid order date.';
  if (expectedDate && !DATE_ONLY.test(expectedDate)) {
    errors.expectedDate = 'Choose a valid expected date.';
  } else if (expectedDate && orderDate && !errors.orderDate && expectedDate < orderDate) {
    errors.expectedDate = 'Expected date cannot be before the order date.';
  }
  return errors;
}

export function PurchaseOrderPage() {
  const navigate = useNavigate();
  const [supplier, setSupplier] = useState<PickerOption | null>(null);
  const [orderDate, setOrderDate] = useState(todayLocal);
  const [expectedDate, setExpectedDate] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(() => [newLineDraft()]);
  const [showAllErrors, setShowAllErrors] = useState(false); // on after the first Save try
  const [headerErrors, setHeaderErrors] = useState<HeaderErrors>({});
  const [lineErrors, setLineErrors] = useState<Record<number, LineErrors>>({}); // from the server
  const [banner, setBanner] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [attempt, setAttempt] = useState(0); // counts Save tries that ended with an error to show
  const saving = useRef(false); // blocks a second Save before the first request ends
  const formRef = useRef<HTMLFormElement>(null);

  // After a Save that shows errors, put the cursor on the first field with a problem
  useEffect(() => {
    if (attempt === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempt]);

  // Any change by the user removes the old error messages
  const edited = () => {
    setBanner(null);
    setHeaderErrors({});
    setLineErrors({});
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving.current) return;
    setBanner(null);
    setLineErrors({});
    setShowAllErrors(true);

    const header = checkHeader(supplier, orderDate, expectedDate);
    const checked = validateLines(lines);
    setHeaderErrors(header);
    if (
      Object.keys(header).length > 0 ||
      Object.keys(checked.errors).length > 0 ||
      checked.totalError
    ) {
      setAttempt((count) => count + 1);
      return;
    }
    if (!supplier) return; // not reachable, checkHeader found no error; keeps the types honest

    saving.current = true;
    setIsSaving(true);
    try {
      const order = await createPurchaseOrder({
        supplierId: supplier.id,
        orderDate,
        expectedDate: expectedDate || null,
        lines: toLineInputs(lines),
      });
      navigate(`/purchase-orders/${order.id}`, {
        replace: true,
        state: { notice: `Purchase order ${order.poNumber} saved as Draft.` },
      });
    } catch (error: unknown) {
      const issue = parsePurchaseOrderIssue(error);
      setHeaderErrors(issue.fieldErrors);
      setLineErrors(issue.lineErrors);
      setBanner(issue.message ?? null);
      setAttempt((count) => count + 1);
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">New purchase order</h1>
        <p className="text-sm text-zinc-500 mt-1">
          Choose a supplier and add the products you want to buy. Save keeps it as a Draft.
        </p>
      </div>

      <form
        ref={formRef}
        aria-label="Purchase order"
        noValidate
        onSubmit={handleSubmit}
        className="space-y-6 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm"
      >
        {banner && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            {banner}
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-3">
          <SearchPicker
            id="po-supplier"
            label="Supplier"
            placeholder="Search by name or phone"
            value={supplier}
            onChange={(chosen) => {
              edited();
              setSupplier(chosen);
            }}
            search={searchSuppliers}
            error={headerErrors.supplierId}
            disabled={isSaving}
          />
          <div className="space-y-1">
            <label htmlFor="po-order-date" className="text-sm font-semibold text-zinc-800">
              Order date
            </label>
            <input
              id="po-order-date"
              type="date"
              value={orderDate}
              onChange={(event) => {
                edited();
                setOrderDate(event.target.value);
              }}
              aria-invalid={Boolean(headerErrors.orderDate)}
              disabled={isSaving}
              className={inputClass}
            />
            {headerErrors.orderDate && (
              <p role="alert" className="text-xs text-rose-700">
                {headerErrors.orderDate}
              </p>
            )}
          </div>
          <div className="space-y-1">
            <label htmlFor="po-expected-date" className="text-sm font-semibold text-zinc-800">
              Expected date
            </label>
            <input
              id="po-expected-date"
              type="date"
              value={expectedDate}
              onChange={(event) => {
                edited();
                setExpectedDate(event.target.value);
              }}
              aria-invalid={Boolean(headerErrors.expectedDate)}
              disabled={isSaving}
              className={inputClass}
            />
            <p className="text-xs text-zinc-500">Optional</p>
            {headerErrors.expectedDate && (
              <p role="alert" className="text-xs text-rose-700">
                {headerErrors.expectedDate}
              </p>
            )}
          </div>
        </div>

        <PurchaseOrderLinesEditor
          lines={lines}
          onChange={(next) => {
            edited();
            setLines(next);
          }}
          showAllErrors={showAllErrors}
          serverErrors={lineErrors}
          disabled={isSaving}
        />

        <div className="flex justify-end border-t border-zinc-200 pt-4">
          <button
            type="submit"
            disabled={isSaving}
            aria-busy={isSaving}
            className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSaving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
