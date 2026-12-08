import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Plus,
  Search,
  Filter,
  AlertCircle,
  PackageCheck,
  AlertTriangle,
  Pencil,
} from 'lucide-react';
import { getStockStatus } from '../utils/stock';
import { fetchProducts, ProductItem } from '../services/api';
import { useAuth } from '../context/AuthContext';

const MOCK_PRODUCTS: ProductItem[] = [
  {
    id: '1',
    sku: 'PRD-001',
    name: 'Wireless Barcode Scanner',
    category: 'Electronics',
    price: '89.99',
    stock: 42,
    minStock: 10,
  },
  {
    id: '2',
    sku: 'PRD-002',
    name: 'Thermal Receipt Printer',
    category: 'Hardware',
    price: '199.50',
    stock: 14,
    minStock: 5,
  },
  {
    id: '3',
    sku: 'PRD-003',
    name: 'Receipt Paper Rolls (Pack of 50)',
    category: 'Supplies',
    price: '34.00',
    stock: 4,
    minStock: 10,
  },
  {
    id: '4',
    sku: 'PRD-004',
    name: 'Heavy Duty Cash Drawer',
    category: 'Hardware',
    price: '120.00',
    stock: 0,
    minStock: 5,
  },
];

export function InventoryPage() {
  const { hasRole } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const canManageProducts = hasRole(['Administrator', 'Store Staff']);
  const [noticeState] = useState(() => ({
    notice: typeof location.state?.notice === 'string' ? location.state.notice : null,
    path: `${location.pathname}${location.search}`,
  }));
  const [products, setProducts] = useState<ProductItem[]>(MOCK_PRODUCTS);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeBanner, setActiveBanner] = useState<string | null>(null);

  useEffect(() => {
    if (noticeState.notice) {
      navigate(noticeState.path, { replace: true, state: null });
    }
  }, [navigate, noticeState]);

  useEffect(() => {
    let active = true;
    fetchProducts().then((data) => {
      if (active && data && data.length > 0) {
        setProducts(data);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const filtered = products.filter(
    (p) =>
      p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.sku.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.category.toLowerCase().includes(searchTerm.toLowerCase()),
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">Inventory Management</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Monitor stock levels, product catalog, and SKU tracking.
          </p>
        </div>
        {canManageProducts && (
          <button
            type="button"
            onClick={() => navigate('/products/new')}
            className="inline-flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-zinc-900 to-zinc-800 hover:from-black hover:to-zinc-900 text-white rounded-lg text-sm font-semibold shadow-sm transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>New product</span>
          </button>
        )}
      </div>

      {noticeState.notice && (
        <div
          role="status"
          className="p-3 bg-emerald-50 border border-emerald-300 rounded-lg text-sm text-emerald-800"
        >
          {noticeState.notice}
        </div>
      )}

      {activeBanner && (
        <div className="p-3 bg-zinc-100 border border-zinc-300 rounded-lg text-xs text-zinc-800 flex items-center justify-between">
          <span>{activeBanner}</span>
          <button
            type="button"
            onClick={() => setActiveBanner(null)}
            className="font-bold ml-4 hover:text-black"
          >
            ✕
          </button>
        </div>
      )}

      {/* Search and Filters */}
      <div className="bg-white p-4 rounded-xl border border-zinc-200 shadow-sm flex flex-col sm:flex-row gap-3 items-center justify-between">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by SKU, product, or category..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-zinc-800 focus:border-zinc-800 bg-zinc-50/40 focus:bg-white text-zinc-900"
          />
        </div>
        <button
          type="button"
          onClick={() =>
            setActiveBanner('Advanced multi-criteria filtering will connect to Prisma in Sprint 2.')
          }
          className="inline-flex items-center gap-2 px-3 py-2 border border-zinc-300 rounded-lg text-sm font-semibold text-zinc-700 hover:bg-zinc-100/80 self-stretch sm:self-auto justify-center transition-colors"
        >
          <Filter className="w-4 h-4 text-zinc-500" />
          <span>Filters</span>
        </button>
      </div>

      {/* Inventory Table */}
      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <AlertTriangle className="w-8 h-8 text-zinc-400 mx-auto" />
            <h3 className="text-sm font-semibold text-zinc-800">No matching products found</h3>
            <p className="text-xs text-zinc-500">
              No inventory item matches &quot;{searchTerm}&quot;. Try adjusting your search term.
            </p>
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-zinc-800 hover:text-black underline"
            >
              Clear search filter
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-100/80 text-zinc-700 border-b border-zinc-200 text-xs uppercase font-semibold">
                <tr>
                  <th className="py-3 px-4">SKU</th>
                  <th className="py-3 px-4">Product Name</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">Unit Price (BDT)</th>
                  <th className="py-3 px-4 text-center">Stock</th>
                  <th className="py-3 px-4">Status (Derived)</th>
                  {canManageProducts && <th className="py-3 px-4">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {filtered.map((product) => {
                  const status = getStockStatus(product.stock, product.minStock);
                  return (
                    <tr key={product.id} className="hover:bg-zinc-50/80 transition-colors">
                      <td className="py-3.5 px-4 font-mono text-xs font-semibold text-zinc-700">
                        {product.sku}
                      </td>
                      <td className="py-3.5 px-4 font-medium text-zinc-900">{product.name}</td>
                      <td className="py-3.5 px-4 text-zinc-600">{product.category}</td>
                      <td className="py-3.5 px-4 text-right font-semibold text-zinc-900">
                        BDT {Number(product.price).toFixed(2)}
                      </td>
                      <td className="py-3.5 px-4 text-center font-semibold text-zinc-800">
                        {product.stock}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                            status === 'In Stock'
                              ? 'bg-zinc-100 text-zinc-800 border border-zinc-300'
                              : status === 'Low Stock'
                                ? 'bg-amber-50 text-amber-800 border border-amber-300'
                                : 'bg-rose-50 text-rose-800 border border-rose-300'
                          }`}
                        >
                          {status === 'In Stock' && (
                            <PackageCheck className="w-3 h-3 text-zinc-600" />
                          )}
                          {status === 'Low Stock' && (
                            <AlertCircle className="w-3 h-3 text-amber-600" />
                          )}
                          {status === 'Out of Stock' && (
                            <AlertTriangle className="w-3 h-3 text-rose-600" />
                          )}
                          {status}
                        </span>
                      </td>
                      {canManageProducts && (
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => navigate(`/products/${product.id}/edit`)}
                            aria-label={`Edit ${product.name}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-300 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
