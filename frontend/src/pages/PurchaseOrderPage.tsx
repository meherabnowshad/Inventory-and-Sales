import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { SuccessNotice } from '../components/common/SuccessNotice';
import { CancelPurchaseOrderDialog } from '../components/purchase-orders/CancelPurchaseOrderDialog';
import { PurchaseOrderLinesEditor } from '../components/purchase-orders/PurchaseOrderLinesEditor';
import { SearchPicker } from '../components/purchase-orders/SearchPicker';
import type { PickerOption } from '../components/purchase-orders/SearchPicker';
import { useNotice } from '../hooks/useNotice';
import {
  cancelPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  orderPurchaseOrder,
  updatePurchaseOrder,
} from '../services/purchaseOrders';
import type {
  PurchaseOrder,
  PurchaseOrderInput,
  PurchaseOrderStatus,
} from '../services/purchaseOrders';
import { listSuppliers } from '../services/suppliers';
import { newLineDraft, toLineInputs, validateLines } from '../utils/purchaseOrderLines';
import type { LineDraft, LineErrors } from '../utils/purchaseOrderLines';
import {
  centsFromServer,
  formatBdt,
  parseQuantity,
  parseUnitCostCents,
} from '../utils/purchaseOrderMoney';
import { parsePurchaseOrderIssue } from '../utils/purchaseOrderErrors';
import type { PurchaseOrderIssue } from '../utils/purchaseOrderErrors';

// IMS-20: the purchase order screen (Administrator and Store Staff only).
// /purchase-orders/new creates a Draft; /purchase-orders/:id opens an order with the IMS-19 API:
// a Draft can be edited, ordered or cancelled, an Ordered order can be cancelled, the rest is read-only

type HeaderErrors = PurchaseOrderIssue['fieldErrors'];
type LoadState = 'loading' | 'ready' | 'notFound' | 'error';

// Same shape the API accepts: a real calendar day written YYYY-MM-DD (4-digit year, not 0000)
const DATE_ONLY = /^(?!0000)\d{4}-\d{2}-\d{2}$/;
// An id in the address must be a whole number of up to 15 digits, so a typo never reaches the server
const ORDER_ID = /^[1-9]\d{0,14}$/;
const NOT_FOUND_MESSAGE = 'This purchase order was not found.';
const EXPECTED_DATE_MESSAGE = 'Choose a valid expected date.';

const inputClass =
  'w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-800 disabled:bg-zinc-100 disabled:text-zinc-500';
const buttonClass =
  'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60';

const STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  DRAFT: 'Draft',
  ORDERED: 'Ordered',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled',
};
const STATUS_BADGE: Record<PurchaseOrderStatus, string> = {
  DRAFT: 'bg-zinc-100 text-zinc-700 border-zinc-300',
  ORDERED: 'bg-sky-50 text-sky-800 border-sky-300',
  RECEIVED: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  CANCELLED: 'bg-rose-50 text-rose-800 border-rose-300',
};
const STATUS_HINT: Record<PurchaseOrderStatus, string> = {
  DRAFT: 'Change it and Save, or Order it when it is ready.',
  ORDERED: 'This order is placed and can no longer be edited. You can still cancel it.',
  RECEIVED: 'This order was received. It is read-only.',
  CANCELLED: 'This order was cancelled. It is read-only.',
};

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
  expectedImpossible: boolean, // typed like 31 Feb: the browser then gives an empty value
): HeaderErrors {
  const errors: HeaderErrors = {};
  if (!supplier) errors.supplierId = 'Choose a supplier.';
  if (!orderDate) errors.orderDate = 'Choose the order date.';
  else if (!DATE_ONLY.test(orderDate)) errors.orderDate = 'Choose a valid order date.';
  if (expectedImpossible || (expectedDate && !DATE_ONLY.test(expectedDate))) {
    errors.expectedDate = EXPECTED_DATE_MESSAGE;
  } else if (expectedDate && orderDate && !errors.orderDate && expectedDate < orderDate) {
    errors.expectedDate = 'Expected date cannot be before the order date.';
  }
  return errors;
}

// True when the form no longer matches the saved order (so "700" and "700.00" are the same cost)
function isChanged(
  order: PurchaseOrder,
  supplier: PickerOption | null,
  orderDate: string,
  expectedDate: string,
  lines: LineDraft[],
): boolean {
  if (supplier?.id !== order.supplier.id) return true;
  if (orderDate !== order.orderDate) return true;
  if (expectedDate !== (order.expectedDate ?? '')) return true;
  if (lines.length !== order.lines.length) return true;
  return lines.some((draft, index) => {
    const saved = order.lines[index];
    return (
      draft.product?.id !== saved.productId ||
      parseQuantity(draft.quantity) !== saved.quantity ||
      parseUnitCostCents(draft.unitCost) !== centsFromServer(saved.unitCost)
    );
  });
}

function toDrafts(order: PurchaseOrder): LineDraft[] {
  return order.lines.map((line) => ({
    key: `po-line-${line.id}`,
    product: { id: line.productId, label: line.productName, detail: line.sku },
    quantity: String(line.quantity),
    unitCost: line.unitCost,
  }));
}

// The route: key makes /purchase-orders/new and /purchase-orders/5 separate screens with their own state
export function PurchaseOrderPage() {
  const { id } = useParams();
  return <PurchaseOrderScreen key={id ?? 'new'} idText={id} />;
}

function PurchaseOrderScreen({ idText }: { idText: string | undefined }) {
  const navigate = useNavigate();
  const location = useLocation();
  const isNew = idText === undefined;
  const orderId = idText !== undefined && ORDER_ID.test(idText) ? Number(idText) : null;
  const idInvalid = !isNew && orderId === null;

  const [order, setOrder] = useState<PurchaseOrder | null>(null); // the saved order, when one is open
  const [loadState, setLoadState] = useState<LoadState>(isNew || idInvalid ? 'ready' : 'loading');
  const [loadMessage, setLoadMessage] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [supplier, setSupplier] = useState<PickerOption | null>(null);
  const [orderDate, setOrderDate] = useState(todayLocal);
  const [expectedDate, setExpectedDate] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(() => [newLineDraft()]);
  const [showAllErrors, setShowAllErrors] = useState(false); // on after the first Save try
  const [headerErrors, setHeaderErrors] = useState<HeaderErrors>({});
  const [lineErrors, setLineErrors] = useState<Record<number, LineErrors>>({}); // from the server
  const [banner, setBanner] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false); // a request is running, every button is off
  const [attempt, setAttempt] = useState(0); // counts tries that ended with an error to show
  const [askCancel, setAskCancel] = useState(false);
  const busy = useRef(false); // blocks a second request before the first one ends
  const formRef = useRef<HTMLFormElement>(null);
  const expectedDateRef = useRef<HTMLInputElement>(null);

  // The message sent along by the page before (after the first save); it hides itself after a few seconds
  const [arrivedNotice] = useState(() =>
    typeof location.state?.notice === 'string' ? (location.state.notice as string) : null,
  );
  const { notice, showNotice, clearNotice } = useNotice(arrivedNotice);
  useEffect(() => {
    // so a page refresh does not show the same message again
    if (arrivedNotice) navigate(location.pathname, { replace: true, state: null });
  }, [arrivedNotice, location.pathname, navigate]);

  // Puts a saved order on the screen (also after Save, Order, Cancel and a reload)
  const apply = useCallback((saved: PurchaseOrder) => {
    setOrder(saved);
    setSupplier({ id: saved.supplier.id, label: saved.supplier.name });
    setOrderDate(saved.orderDate);
    setExpectedDate(saved.expectedDate ?? '');
    setLines(toDrafts(saved));
    setHeaderErrors({});
    setLineErrors({});
    setShowAllErrors(false);
  }, []);

  useEffect(() => {
    if (orderId === null) return;
    let stale = false;
    setLoadState('loading');
    getPurchaseOrder(orderId)
      .then((saved) => {
        if (stale) return;
        apply(saved);
        setLoadState('ready');
      })
      .catch((error: unknown) => {
        if (stale) return;
        const issue = parsePurchaseOrderIssue(error);
        if (issue.notFound) {
          setLoadState('notFound');
        } else {
          setLoadMessage(issue.message ?? 'Something went wrong. Please try again.');
          setLoadState('error');
        }
      });
    return () => {
      stale = true;
    };
  }, [orderId, reloadKey, apply]);

  // After a try that shows errors, put the cursor on the first field with a problem
  useEffect(() => {
    if (attempt === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempt]);

  // Any change by the user removes the old messages
  const edited = () => {
    setBanner(null);
    setHeaderErrors({});
    setLineErrors({});
    clearNotice();
  };

  // An impossible date has no value, only this flag tells it apart from an empty field
  const isExpectedImpossible = () => expectedDateRef.current?.validity.badInput === true;

  // No change event fires for an impossible date in an empty field, so it is checked on leaving it
  const checkExpectedOnLeave = () => {
    const impossible = isExpectedImpossible();
    setHeaderErrors((current) => {
      if (impossible) return { ...current, expectedDate: EXPECTED_DATE_MESSAGE };
      const fixed = !expectedDate || DATE_ONLY.test(expectedDate);
      if (current.expectedDate !== EXPECTED_DATE_MESSAGE || !fixed) return current;
      return { ...current, expectedDate: undefined };
    });
  };

  // Runs one request: one at a time, every error shown the same way
  const runAction = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setIsBusy(true);
    setBanner(null);
    setLineErrors({});
    try {
      await work();
    } catch (error: unknown) {
      const issue = parsePurchaseOrderIssue(error);
      setHeaderErrors(issue.fieldErrors);
      setLineErrors(issue.lineErrors);
      setBanner(issue.message ?? null);
      setAttempt((count) => count + 1);
      if (issue.notFound) setLoadState('notFound');
      if (issue.reload && orderId !== null) {
        // the order is not in the state we thought: show the real one, and keep the message
        try {
          apply(await getPurchaseOrder(orderId));
        } catch {
          // the message above is already on the screen; Order and Cancel stay as they were
        }
      }
    } finally {
      busy.current = false;
      setIsBusy(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    setBanner(null);
    setLineErrors({});
    setShowAllErrors(true);

    const header = checkHeader(supplier, orderDate, expectedDate, isExpectedImpossible());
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

    const input: PurchaseOrderInput = {
      supplierId: supplier.id,
      orderDate,
      expectedDate: expectedDate || null,
      lines: toLineInputs(lines),
    };
    await runAction(async () => {
      if (orderId === null) {
        const created = await createPurchaseOrder(input);
        navigate(`/purchase-orders/${created.id}`, {
          replace: true,
          state: { notice: `Purchase order ${created.poNumber} saved as Draft.` },
        });
        return;
      }
      apply(await updatePurchaseOrder(orderId, input));
      showNotice('Changes saved.');
    });
  };

  const handleOrder = async () => {
    // Order sends no form values, so an impossible date on the screen would be lost for good
    if (isExpectedImpossible()) {
      setHeaderErrors({ expectedDate: EXPECTED_DATE_MESSAGE });
      setAttempt((count) => count + 1);
      return;
    }
    await runAction(async () => {
      if (orderId === null) return;
      const ordered = await orderPurchaseOrder(orderId);
      apply(ordered);
      showNotice(`Purchase order ${ordered.poNumber} ordered.`);
    });
  };

  // Called by the dialog; the dialog closes whatever the answer was, a refusal shows on the page
  const handleCancel = async () => {
    await runAction(async () => {
      if (orderId === null) return;
      const cancelled = await cancelPurchaseOrder(orderId);
      apply(cancelled);
      showNotice(`Purchase order ${cancelled.poNumber} cancelled.`);
    });
    setAskCancel(false);
  };

  if (idInvalid || loadState === 'notFound') {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">Purchase order</h1>
        <div className="space-y-3 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm">
          <p className="text-sm text-zinc-700">{NOT_FOUND_MESSAGE}</p>
          <Link
            to="/purchase-orders/new"
            className="inline-block rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800"
          >
            New purchase order
          </Link>
        </div>
      </div>
    );
  }

  if (loadState === 'loading') {
    return (
      <div className="flex items-center gap-2 text-sm text-zinc-600" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        <span>Loading purchase order…</span>
      </div>
    );
  }

  if (loadState === 'error') {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">Purchase order</h1>
        <div
          role="alert"
          className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800"
        >
          <p>{loadMessage}</p>
          <button
            type="button"
            onClick={() => setReloadKey((count) => count + 1)}
            className={`${buttonClass} bg-zinc-900 text-white hover:bg-zinc-800`}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  const status = order?.status ?? 'DRAFT';
  const readOnly = status !== 'DRAFT'; // only a Draft can be edited
  const next = order?.allowedNextStatuses ?? [];
  const dirty = order !== null && isChanged(order, supplier, orderDate, expectedDate, lines);
  const showSave = status === 'DRAFT';
  const showOrder = order !== null && next.includes('ORDERED');
  const showCancel = order !== null && next.includes('CANCELLED');

  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">
            {order ? `Purchase order ${order.poNumber}` : 'New purchase order'}
          </h1>
          {order && (
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[status]}`}
            >
              {STATUS_LABEL[status]}
            </span>
          )}
        </div>
        <p className="text-sm text-zinc-500 mt-1">
          {order
            ? STATUS_HINT[status]
            : 'Choose a supplier and add the products you want to buy. Save keeps it as a Draft.'}
        </p>
      </div>

      <SuccessNotice message={notice} onDismiss={clearNotice} />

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
            disabled={isBusy || readOnly}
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
              disabled={isBusy || readOnly}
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
              ref={expectedDateRef}
              type="date"
              value={expectedDate}
              onChange={(event) => {
                edited();
                setExpectedDate(event.target.value);
              }}
              onBlur={checkExpectedOnLeave}
              aria-invalid={Boolean(headerErrors.expectedDate)}
              disabled={isBusy || readOnly}
              className={inputClass}
            />
            {!readOnly && <p className="text-xs text-zinc-500">Optional</p>}
            {headerErrors.expectedDate && (
              <p role="alert" className="text-xs text-rose-700">
                {headerErrors.expectedDate}
              </p>
            )}
          </div>
        </div>

        <PurchaseOrderLinesEditor
          lines={lines}
          onChange={(nextLines) => {
            edited();
            setLines(nextLines);
          }}
          showAllErrors={showAllErrors}
          serverErrors={lineErrors}
          disabled={isBusy}
          readOnly={readOnly}
        />

        {order && (
          <div
            role="group"
            aria-label="Saved total"
            className="flex items-center justify-between rounded-lg bg-zinc-50 px-4 py-3 text-sm"
          >
            <span className="font-semibold text-zinc-800">Saved total</span>
            <span className="font-bold text-zinc-900">
              {formatBdt(centsFromServer(order.total))}
            </span>
          </div>
        )}

        {(showSave || showOrder || showCancel) && (
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-zinc-200 pt-4">
            {showOrder && dirty && (
              <p className="mr-auto text-sm text-amber-700">Save your changes before ordering.</p>
            )}
            {showCancel && (
              <button
                type="button"
                onClick={() => setAskCancel(true)}
                disabled={isBusy}
                className={`${buttonClass} border border-rose-300 text-rose-700 hover:bg-rose-50`}
              >
                Cancel order
              </button>
            )}
            {showOrder && (
              <button
                type="button"
                onClick={handleOrder}
                disabled={isBusy || dirty}
                className={`${buttonClass} border border-zinc-300 text-zinc-800 hover:bg-zinc-100`}
              >
                Order
              </button>
            )}
            {showSave && (
              <button
                type="submit"
                disabled={isBusy || (order !== null && !dirty)}
                aria-busy={isBusy}
                className={`${buttonClass} bg-zinc-900 text-white hover:bg-zinc-800`}
              >
                {isBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Save
              </button>
            )}
          </div>
        )}
      </form>

      {askCancel && order && (
        <CancelPurchaseOrderDialog
          poNumber={order.poNumber}
          onClose={() => setAskCancel(false)}
          onConfirm={handleCancel}
        />
      )}
    </div>
  );
}
