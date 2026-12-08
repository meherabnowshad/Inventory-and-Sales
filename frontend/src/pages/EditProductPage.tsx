import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ProductForm, type ProductFormInput } from '../components/products/ProductForm';
import {
  getProduct,
  updateProduct,
  type Product,
  type UpdateProductInput,
} from '../services/products';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'not-found' }
  | { kind: 'error' }
  | { kind: 'ready'; product: Product };

function isNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const response = (error as { response?: unknown }).response;
  if (typeof response !== 'object' || response === null) return false;
  return (response as { status?: unknown }).status === 404;
}

export function EditProductPage() {
  const { id: rawId } = useParams();
  const navigate = useNavigate();
  const [loadState, setLoadState] = useState<LoadState>({ kind: 'loading' });
  const id = Number(rawId);

  useEffect(() => {
    let active = true;
    if (!Number.isSafeInteger(id) || id < 1) {
      setLoadState({ kind: 'not-found' });
      return () => {
        active = false;
      };
    }

    setLoadState({ kind: 'loading' });
    getProduct(id)
      .then((product) => {
        if (active) setLoadState({ kind: 'ready', product });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadState(isNotFound(error) ? { kind: 'not-found' } : { kind: 'error' });
      });

    return () => {
      active = false;
    };
  }, [id]);

  if (loadState.kind === 'loading') {
    return (
      <p role="status" className="text-sm text-zinc-500">
        Loading product...
      </p>
    );
  }

  if (loadState.kind !== 'ready') {
    const notFound = loadState.kind === 'not-found';
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-zinc-900">
          {notFound ? 'Product not found' : 'Could not load product'}
        </h1>
        {!notFound && (
          <p role="alert" className="text-sm text-rose-700">
            Could not load product. Please try again.
          </p>
        )}
        {notFound && (
          <p role="alert" className="text-sm text-zinc-600">
            This product may have been removed.
          </p>
        )}
        <Link
          to="/inventory"
          className="inline-flex items-center justify-center px-4 py-2 rounded-lg border border-zinc-300 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"
        >
          Back to inventory
        </Link>
      </div>
    );
  }

  const { product } = loadState;
  const saveChanges = (input: ProductFormInput): Promise<Product> => {
    const changes: UpdateProductInput = {};
    if (input.sku !== product.sku) changes.sku = input.sku;
    if (input.name !== product.name) changes.name = input.name;
    if (input.categoryId !== product.categoryId) changes.categoryId = input.categoryId;
    if (input.purchasePrice !== Number(product.purchasePrice))
      changes.purchasePrice = input.purchasePrice;
    if (input.sellingPrice !== Number(product.sellingPrice))
      changes.sellingPrice = input.sellingPrice;
    if (input.minStock !== product.minStock) changes.minStock = input.minStock;
    if (input.isActive !== product.isActive) changes.isActive = input.isActive;
    return updateProduct(product.id, changes);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">Edit product</h1>
          <p className="text-sm text-zinc-500 mt-1">Update the inventory catalog product.</p>
        </div>
        <Link
          to="/inventory"
          className="inline-flex items-center justify-center px-4 py-2 rounded-lg border border-zinc-300 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"
        >
          Back to inventory
        </Link>
      </div>

      <ProductForm
        editMode
        initialValues={{
          sku: product.sku,
          name: product.name,
          categoryId: product.categoryId,
          purchasePrice: product.purchasePrice,
          sellingPrice: product.sellingPrice,
          minStock: product.minStock,
          isActive: product.isActive,
        }}
        onSave={saveChanges}
        onCancel={() => navigate('/inventory')}
        submitLabel="Save changes"
        onSaved={(updated) =>
          navigate('/inventory', {
            replace: true,
            state: { notice: `Product "${updated.name}" updated.` },
          })
        }
      />
    </div>
  );
}
