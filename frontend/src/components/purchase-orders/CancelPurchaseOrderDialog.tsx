import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface CancelPurchaseOrderDialogProps {
  poNumber: string;
  onClose: () => void; // "Keep order"
  // Sends the cancel request. PurchaseOrderPage handles any error itself and closes this dialog afterwards
  onConfirm: () => Promise<void>;
}

// IMS-20: Cancel asks for confirmation first, because a Cancelled order cannot be changed back. Order does not ask
export function CancelPurchaseOrderDialog({
  poNumber,
  onClose,
  onConfirm,
}: CancelPurchaseOrderDialogProps) {
  const [isBusy, setIsBusy] = useState(false);
  const running = useRef(false); // blocks a second press before the screen has turned the buttons off

  const handleConfirm = async () => {
    if (running.current) return;
    running.current = true;
    setIsBusy(true);
    try {
      await onConfirm();
    } finally {
      running.current = false;
      setIsBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-po-title"
    >
      <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl">
        <h2 id="cancel-po-title" className="text-lg font-bold text-zinc-900">
          Cancel purchase order?
        </h2>
        <p className="text-sm text-zinc-700">
          Purchase order {poNumber} will be cancelled. This cannot be undone: a cancelled order can
          no longer be edited or ordered.
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-60"
          >
            Keep order
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isBusy}
            className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
          >
            {isBusy ? 'Cancelling...' : 'Cancel order'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
