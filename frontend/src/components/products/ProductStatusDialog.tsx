import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { readApiError } from '../../services/api';
import { updateProduct } from '../../services/products';
import type { ProductListItem } from '../../services/products';

interface ProductStatusDialogProps {
  product: ProductListItem;
  onClose: () => void;
  onDone: (message: string) => void;
}

// FR-PRD-05: deactivate or reactivate a product from the inventory list. Sends only isActive.
// There is no delete (BR-14): an inactive product keeps its stock and history
export function ProductStatusDialog({ product, onClose, onDone }: ProductStatusDialogProps) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shouldActivate = !product.isActive;
  const action = shouldActivate ? 'Reactivate' : 'Deactivate';

  const handleConfirm = async () => {
    setIsBusy(true);
    setError(null);
    try {
      await updateProduct(product.id, { isActive: shouldActivate });
      onDone(`Product "${product.name}" ${shouldActivate ? 'reactivated' : 'deactivated'}.`);
    } catch (requestError: unknown) {
      const { status, code } = readApiError(requestError);
      if (code === 'CATEGORY_INACTIVE' || code === 'CATEGORY_NOT_FOUND')
        setError(
          'This product is in an inactive category. Reactivate the category first, or edit the product to choose another category.',
        );
      else if (status === 403) setError('You do not have permission to manage products.');
      else if (status === 404) setError('This product no longer exists.');
      else
        setError(
          `Could not ${shouldActivate ? 'reactivate' : 'deactivate'} the product. Please try again.`,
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
      aria-labelledby="product-status-title"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <h2 id="product-status-title" className="text-lg font-bold text-zinc-900">
            {action} product?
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
            ? `"${product.name}" will be active again and can be used in new sales and purchase orders.`
            : `"${product.name}" will be marked inactive. It cannot be used in new sales or purchase orders; its stock and history stay.`}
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
