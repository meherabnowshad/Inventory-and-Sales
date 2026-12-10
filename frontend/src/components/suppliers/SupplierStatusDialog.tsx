import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { readApiError } from '../../services/api';
import { updateSupplier } from '../../services/suppliers';
import type { Supplier } from '../../services/suppliers';

interface SupplierStatusDialogProps {
  supplier: Supplier;
  onClose: () => void;
  onDone: (message: string) => void;
}

// FR-SUP-02: deactivate or reactivate. Sends only isActive
export function SupplierStatusDialog({ supplier, onClose, onDone }: SupplierStatusDialogProps) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shouldActivate = !supplier.isActive;
  const action = shouldActivate ? 'Reactivate' : 'Deactivate';

  const handleConfirm = async () => {
    setIsBusy(true);
    setError(null);
    try {
      await updateSupplier(supplier.id, { isActive: shouldActivate });
      onDone(`Supplier "${supplier.name}" ${shouldActivate ? 'reactivated' : 'deactivated'}.`);
    } catch (requestError: unknown) {
      const status = readApiError(requestError).status;
      if (status === 403) setError('You do not have permission to manage suppliers.');
      else if (status === 404) setError('This supplier no longer exists.');
      else
        setError(
          `Could not ${shouldActivate ? 'reactivate' : 'deactivate'} the supplier. Please try again.`,
        );
    } finally {
      setIsBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="supplier-status-title"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <h2 id="supplier-status-title" className="text-lg font-bold text-zinc-900">
            {action} supplier?
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-zinc-400 hover:text-zinc-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-sm text-zinc-700">
          {shouldActivate
            ? `"${supplier.name}" will be active again and can be chosen for new purchase orders.`
            : `"${supplier.name}" will be marked inactive. It cannot be chosen for new purchase orders; its old orders stay readable.`}
        </p>

        {error && (
          <p role="alert" className="text-sm text-rose-700">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-zinc-300 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isBusy}
            className="px-4 py-2 rounded-lg bg-zinc-900 text-sm font-semibold text-white hover:bg-black disabled:opacity-60"
          >
            {isBusy ? (shouldActivate ? 'Reactivating...' : 'Deactivating...') : action}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
