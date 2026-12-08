import { Link, useNavigate } from 'react-router-dom';
import { ProductForm } from '../components/products/ProductForm';
import { createProduct } from '../services/products';

export function NewProductPage() {
  const navigate = useNavigate();

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">New product</h1>
          <p className="text-sm text-zinc-500 mt-1">Add a product to the inventory catalog.</p>
        </div>
        <Link
          to="/inventory"
          className="inline-flex items-center justify-center px-4 py-2 rounded-lg border border-zinc-300 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"
        >
          Back to inventory
        </Link>
      </div>

      <ProductForm
        onSave={createProduct}
        onCancel={() => navigate('/inventory')}
        onSaved={(product) =>
          navigate('/inventory', {
            replace: true,
            state: { notice: `Product "${product.name}" created.` },
          })
        }
      />
    </div>
  );
}
