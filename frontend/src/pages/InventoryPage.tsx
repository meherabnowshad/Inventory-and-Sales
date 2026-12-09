import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Loader2,
  PackageCheck,
  PackageSearch,
  Pencil,
  Plus,
  Search,
} from 'lucide-react';
import { getStockStatus } from '../utils/stock';
import { fetchCategories } from '../services/api';
import type { CategoryItem } from '../services/api';
import { listProducts } from '../services/products';
import type {
  ProductListItem,
  ProductSortField,
  ProductSortOrder,
  ProductStatusFilter,
} from '../services/products';
import { useAuth } from '../context/AuthContext';

// IMS-12 | FR-PRD-06: the backend pages the list; 20 rows per page (BA decision on IMS-12)
export const PAGE_SIZE = 20;

const STATUS_FILTERS: { value: ProductStatusFilter; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'all', label: 'All' },
];

type SortOptionValue = `${ProductSortField}:${ProductSortOrder}`;

const DEFAULT_SORT: SortOptionValue = 'name:asc';

const SORT_OPTIONS: { value: SortOptionValue; label: string }[] = [
  { value: 'name:asc', label: 'Name (A–Z)' },
  { value: 'name:desc', label: 'Name (Z–A)' },
  { value: 'sku:asc', label: 'SKU (A–Z)' },
  { value: 'sku:desc', label: 'SKU (Z–A)' },
  { value: 'stock:asc', label: 'Stock (Low–High)' },
  { value: 'stock:desc', label: 'Stock (High–Low)' },
];

export function InventoryPage() {
  const { hasRole } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // Edit, New product and the status filter: Administrator and Store Staff only.
  // Sales Staff always gets active products from the backend, so the filter is hidden for them
  const canManageProducts = hasRole(['Administrator', 'Store Staff']);
  const [noticeState] = useState(() => ({
    notice: typeof location.state?.notice === 'string' ? location.state.notice : null,
    path: `${location.pathname}${location.search}`,
  }));

  const [products, setProducts] = useState<ProductListItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState<ProductStatusFilter>('active');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortOptionValue>(DEFAULT_SORT);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (noticeState.notice) {
      navigate(noticeState.path, { replace: true, state: null });
    }
  }, [navigate, noticeState]);

  // Categories for the filter. Inactive ones are kept: their products can still be listed.
  // If this call fails the list still works, only without the category filter options
  useEffect(() => {
    let active = true;
    fetchCategories('all')
      .then((items) => {
        if (active) setCategories(items);
      })
      .catch(() => {
        if (active) setCategories([]);
      });
    return () => {
      active = false;
    };
  }, []);

  // Search only after the user stops typing. Back to page 1 only when the term really changed,
  // so a page the user just moved to is not reset
  useEffect(() => {
    const next = search.trim();
    if (next === debouncedSearch) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(next);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, debouncedSearch]);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError(null);
    const [sortField, sortOrder] = sortBy.split(':') as [ProductSortField, ProductSortOrder];
    listProducts({
      q: debouncedSearch || undefined,
      categoryId: categoryId ? Number(categoryId) : undefined,
      status: canManageProducts ? status : undefined,
      lowStock: lowStockOnly || undefined,
      ...(sortBy !== DEFAULT_SORT ? { sort: sortField, order: sortOrder } : {}),
      page,
      pageSize: PAGE_SIZE,
    })
      .then((response) => {
        if (!active) return;
        setProducts(response.items);
        setTotal(response.total);
      })
      .catch(() => {
        if (active) setError('Could not load products. Please try again.');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    debouncedSearch,
    categoryId,
    status,
    lowStockOnly,
    sortBy,
    page,
    canManageProducts,
    reloadKey,
  ]);

  const hasFilters =
    debouncedSearch !== '' ||
    categoryId !== '' ||
    lowStockOnly ||
    status !== 'active' ||
    sortBy !== DEFAULT_SORT;

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setCategoryId('');
    setStatus('active');
    setLowStockOnly(false);
    setSortBy(DEFAULT_SORT);
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const firstItem = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastItem = Math.min(page * PAGE_SIZE, total);
  // Sales Staff only ever sees active products, so the column is shown to the managing roles only
  const showActiveColumn = canManageProducts;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">Inventory Management</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Search the product catalog and monitor stock levels.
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

      {/* Search and Filters */}
      <div className="bg-white p-4 rounded-xl border border-zinc-200 shadow-sm space-y-3">
        {/* Top-right: Low stock toggle */}
        <div className="flex justify-end">
          <label className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-800">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(event) => {
                setLowStockOnly(event.target.checked);
                setPage(1);
              }}
              className="h-4 w-4 rounded border-zinc-300"
            />
            Low stock only
          </label>
        </div>

        {/* Main row: Search, Category, Sort by, and Status aligned */}
        <div className="flex flex-col lg:flex-row gap-3 lg:items-end lg:justify-between">
          {/* Left: what to look for */}
          <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
            <div className="space-y-1 w-full lg:w-72">
              <label htmlFor="product-search" className="text-sm font-semibold text-zinc-800">
                Search products
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="product-search"
                  type="search"
                  placeholder="Search by name or SKU"
                  value={search}
                  maxLength={120}
                  onChange={(event) => setSearch(event.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-sm border border-zinc-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-zinc-800 focus:border-zinc-800 bg-zinc-50/40 focus:bg-white text-zinc-900"
                />
              </div>
            </div>

            <div className="space-y-1 w-full lg:w-52">
              <label
                htmlFor="product-category-filter"
                className="text-sm font-semibold text-zinc-800"
              >
                Category
              </label>
              <select
                id="product-category-filter"
                value={categoryId}
                onChange={(event) => {
                  setCategoryId(event.target.value);
                  setPage(1);
                }}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-800"
              >
                <option value="">All categories</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.isActive ? category.name : `${category.name} (inactive)`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Right: sort and status */}
          <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
            <div className="space-y-1">
              <label htmlFor="product-sort" className="block text-sm font-semibold text-zinc-800">
                Sort by
              </label>
              <select
                id="product-sort"
                value={sortBy}
                onChange={(event) => {
                  setSortBy(event.target.value as SortOptionValue);
                  setPage(1);
                }}
                className="w-full sm:w-44 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-800"
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            {canManageProducts && (
              <div className="space-y-1">
                <span className="block text-sm font-semibold text-zinc-800">Status</span>
                <div
                  role="group"
                  aria-label="Filter by status"
                  className="inline-flex rounded-lg border border-zinc-300 bg-white p-1"
                >
                  {STATUS_FILTERS.map((filter) => (
                    <button
                      key={filter.value}
                      type="button"
                      aria-pressed={status === filter.value}
                      onClick={() => {
                        setStatus(filter.value);
                        setPage(1);
                      }}
                      className={`px-3 py-1 rounded-md text-sm font-semibold transition-colors ${
                        status === filter.value
                          ? 'bg-zinc-900 text-white'
                          : 'text-zinc-600 hover:bg-zinc-100'
                      }`}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inventory Table */}
      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="p-12 flex items-center justify-center gap-2 text-sm text-zinc-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading products...</span>
          </div>
        ) : error ? (
          <div role="alert" className="p-12 text-center space-y-2">
            <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
            <p className="text-sm font-semibold text-zinc-800">{error}</p>
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-zinc-800 hover:text-black underline"
            >
              Try again
            </button>
          </div>
        ) : products.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <PackageSearch className="w-8 h-8 text-zinc-400 mx-auto" />
            <h3 className="text-sm font-semibold text-zinc-800">
              {hasFilters ? 'No products match your search or filters.' : 'No products yet.'}
            </h3>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-zinc-800 hover:text-black underline"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-100/80 text-zinc-700 border-b border-zinc-200 text-xs uppercase font-semibold">
                <tr>
                  <th className="py-3 px-4">SKU</th>
                  <th className="py-3 px-4">Product Name</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">Selling Price (BDT)</th>
                  <th className="py-3 px-4 text-center">Stock</th>
                  <th className="py-3 px-4">Stock Status</th>
                  {showActiveColumn && <th className="py-3 px-4">Product Status</th>}
                  {canManageProducts && <th className="py-3 px-4">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {products.map((product) => {
                  const stockStatus = getStockStatus(product.stockQty, product.lowStock);
                  return (
                    <tr key={product.id} className="hover:bg-zinc-50/80 transition-colors">
                      <td className="py-3.5 px-4 font-mono text-xs font-semibold text-zinc-700">
                        {product.sku}
                      </td>
                      <td className="py-3.5 px-4 font-medium text-zinc-900">{product.name}</td>
                      <td className="py-3.5 px-4 text-zinc-600">{product.categoryName}</td>
                      <td className="py-3.5 px-4 text-right font-semibold text-zinc-900">
                        BDT {Number(product.sellingPrice).toFixed(2)}
                      </td>
                      <td className="py-3.5 px-4 text-center font-semibold text-zinc-800">
                        {product.stockQty}
                        <span className="block text-[11px] font-normal text-zinc-500">
                          min {product.minStock}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                            stockStatus === 'In Stock'
                              ? 'bg-zinc-100 text-zinc-800 border border-zinc-300'
                              : stockStatus === 'Low Stock'
                                ? 'bg-amber-50 text-amber-800 border border-amber-300'
                                : 'bg-rose-50 text-rose-800 border border-rose-300'
                          }`}
                        >
                          {stockStatus === 'In Stock' && (
                            <PackageCheck className="w-3 h-3 text-zinc-600" />
                          )}
                          {stockStatus === 'Low Stock' && (
                            <AlertCircle className="w-3 h-3 text-amber-600" />
                          )}
                          {stockStatus === 'Out of Stock' && (
                            <AlertTriangle className="w-3 h-3 text-rose-600" />
                          )}
                          {stockStatus}
                        </span>
                      </td>
                      {showActiveColumn && (
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                              product.isActive
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                                : 'bg-zinc-100 text-zinc-600 border border-zinc-300'
                            }`}
                          >
                            {product.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                      )}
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
        {!isLoading && !error && total > 0 && (
          <div className="flex items-center justify-between border-t border-zinc-200 px-4 py-3 text-sm text-zinc-600">
            <span>
              Showing {firstItem}-{lastItem} of {total}
            </span>
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline text-xs text-zinc-500">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page <= 1}
                aria-label="Previous page"
                className="px-3 py-1.5 rounded-lg border border-zinc-300 font-semibold hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                disabled={page >= totalPages}
                aria-label="Next page"
                className="px-3 py-1.5 rounded-lg border border-zinc-300 font-semibold hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
