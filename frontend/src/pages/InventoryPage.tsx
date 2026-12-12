import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Ban,
  ChevronsUpDown,
  Loader2,
  PackageCheck,
  PackageSearch,
  Pencil,
  Plus,
  RotateCcw,
  Search,
} from 'lucide-react';
import { ProductStatusDialog } from '../components/products/ProductStatusDialog';
import { SuccessNotice } from '../components/common/SuccessNotice';
import { useNotice } from '../hooks/useNotice';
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

// null = no column chosen: the backend's default order (Product Name A–Z), every header shows ⇅
type SortState = SortOptionValue | null;

interface SortHeaderProps {
  field: ProductSortField;
  label: string;
  sortBy: SortState;
  onSort: (field: ProductSortField) => void;
  className?: string;
}

// A sortable column header (SKU, Product Name, Stock). Clicks on the same column go
// ascending -> descending -> default order. aria-sort tells screen readers the current order
function SortHeader({ field, label, sortBy, onSort, className = '' }: SortHeaderProps) {
  const [activeField, activeOrder] = sortBy ? sortBy.split(':') : [null, null];
  const isActive = activeField === field;
  const Icon = !isActive ? ChevronsUpDown : activeOrder === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      className={`py-3 px-3 ${className}`}
      aria-sort={isActive ? (activeOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => onSort(field)}
        className={`inline-flex items-center gap-1 uppercase font-semibold rounded hover:text-zinc-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-800 ${
          isActive ? 'text-zinc-900' : 'text-zinc-700'
        }`}
      >
        {label}
        <Icon
          className={`w-3.5 h-3.5 ${isActive ? 'text-zinc-900' : 'text-zinc-400'}`}
          aria-hidden="true"
        />
      </button>
    </th>
  );
}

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
  // The message from New / Edit product hides itself after a few seconds (hooks/useNotice.ts)
  const { notice, showNotice, clearNotice } = useNotice(noticeState.notice);

  const [products, setProducts] = useState<ProductListItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState<ProductStatusFilter>('active');
  // ?lowStock=1 (the Dashboard "Low Stock Alerts" card) starts with "Low stock only" ticked
  const [lowStockOnly, setLowStockOnly] = useState(
    () => new URLSearchParams(location.search).get('lowStock') === '1',
  );
  const [sortBy, setSortBy] = useState<SortState>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // the product whose Deactivate / Reactivate dialog is open (FR-PRD-05)
  const [statusTarget, setStatusTarget] = useState<ProductListItem | null>(null);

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
    const [sortField, sortOrder] = (sortBy?.split(':') ?? []) as [
      ProductSortField?,
      ProductSortOrder?,
    ];
    listProducts({
      q: debouncedSearch || undefined,
      categoryId: categoryId ? Number(categoryId) : undefined,
      status: canManageProducts ? status : undefined,
      lowStock: lowStockOnly || undefined,
      ...(sortField && sortOrder ? { sort: sortField, order: sortOrder } : {}),
      page,
      pageSize: PAGE_SIZE,
    })
      .then((response) => {
        if (!active) return;
        // This page became empty (e.g. its last product was deactivated while "Active" is on)
        // but others still match: go to the new last page instead of showing "no products"
        if (response.items.length === 0 && response.total > 0 && page > 1) {
          setPage(Math.ceil(response.total / PAGE_SIZE));
          return;
        }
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

  const handleStatusChanged = useCallback(
    (message: string) => {
      setStatusTarget(null);
      showNotice(message);
      setReloadKey((key) => key + 1);
    },
    [showNotice],
  );

  const hasFilters =
    debouncedSearch !== '' || categoryId !== '' || lowStockOnly || status !== 'active';

  // Click on a sortable column header, 3 steps on the same column: ascending -> descending ->
  // back to the default order. Another column always starts at ascending
  const handleSort = (field: ProductSortField) => {
    clearNotice();
    setSortBy((current) => {
      if (current === `${field}:asc`) return `${field}:desc`;
      if (current === `${field}:desc`) return null;
      return `${field}:asc`;
    });
    setPage(1);
  };

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setCategoryId('');
    setStatus('active');
    setLowStockOnly(false);
    setSortBy(null);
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

      <SuccessNotice message={notice} onDismiss={clearNotice} />

      {/* Filter bar: one row, same height everywhere; labels stay for screen readers only */}
      <div className="bg-white p-3 rounded-xl border border-zinc-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0 basis-full sm:basis-auto">
          <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
            <label htmlFor="product-search" className="sr-only">
              Search products
            </label>
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="product-search"
              type="search"
              placeholder="Search by name or SKU"
              value={search}
              maxLength={120}
              onChange={(event) => {
                clearNotice();
                setSearch(event.target.value);
              }}
              className="w-full pl-9 pr-3 h-9 rounded-lg border border-zinc-300 bg-white text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-800"
            />
          </div>
          <div className="w-full sm:w-48">
            <label htmlFor="product-category-filter" className="sr-only">
              Category
            </label>
            <select
              id="product-category-filter"
              value={categoryId}
              onChange={(event) => {
                clearNotice();
                setCategoryId(event.target.value);
                setPage(1);
              }}
              className="w-full px-3 h-9 rounded-lg border border-zinc-300 bg-white text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-800"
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
        <div className="flex flex-wrap items-center gap-3 ml-auto">
          <label className="inline-flex h-9 items-center gap-2 text-sm font-semibold text-zinc-800 whitespace-nowrap">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(event) => {
                clearNotice();
                setLowStockOnly(event.target.checked);
                setPage(1);
              }}
              className="h-4 w-4 rounded border-zinc-300"
            />
            Low stock only
          </label>
          {canManageProducts && (
            <div
              role="group"
              aria-label="Filter by status"
              className="inline-flex h-9 items-center rounded-lg border border-zinc-300 bg-white p-0.5"
            >
              {STATUS_FILTERS.map((filter) => (
                <button
                  key={filter.value}
                  type="button"
                  aria-pressed={status === filter.value}
                  onClick={() => {
                    clearNotice();
                    setStatus(filter.value);
                    setPage(1);
                  }}
                  className={`h-full px-3 rounded-md text-sm font-semibold transition-colors ${
                    status === filter.value
                      ? 'bg-zinc-900 text-white'
                      : 'text-zinc-600 hover:bg-zinc-100'
                  }`}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          )}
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
                  <SortHeader field="sku" label="SKU" sortBy={sortBy} onSort={handleSort} />
                  <SortHeader
                    field="name"
                    label="Product Name"
                    sortBy={sortBy}
                    onSort={handleSort}
                  />
                  <th className="py-3 px-3">Category</th>
                  <th className="py-3 px-3 text-right">Selling Price (BDT)</th>
                  <SortHeader
                    field="stock"
                    label="Stock"
                    sortBy={sortBy}
                    onSort={handleSort}
                    className="text-center"
                  />
                  <th className="py-3 px-3">Stock Status</th>
                  {showActiveColumn && <th className="py-3 px-3">Product Status</th>}
                  {canManageProducts && <th className="py-3 px-3">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {products.map((product) => {
                  const stockStatus = getStockStatus(product.stockQty, product.lowStock);
                  return (
                    <tr key={product.id} className="hover:bg-zinc-50/80 transition-colors">
                      <td className="py-3 px-3 font-mono text-xs font-semibold text-zinc-700 whitespace-nowrap">
                        {product.sku}
                      </td>
                      <td className="py-3 px-3 font-medium text-zinc-900">{product.name}</td>
                      <td className="py-3 px-3 text-zinc-600">{product.categoryName}</td>
                      <td className="py-3 px-3 text-right font-semibold text-zinc-900">
                        BDT {Number(product.sellingPrice).toFixed(2)}
                      </td>
                      <td className="py-3 px-3 text-center font-semibold text-zinc-800 leading-5 align-middle">
                        {product.stockQty}
                        <span className="block mt-0.5 text-[11px] leading-4 font-normal text-zinc-500 whitespace-nowrap">
                          min {product.minStock}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${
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
                        <td className="py-3 px-3">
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
                        <td className="py-3 px-3">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => navigate(`/products/${product.id}/edit`)}
                              aria-label={`Edit ${product.name}`}
                              title="Edit"
                              className="inline-flex items-center gap-1 px-2 xl:px-2.5 py-1.5 rounded-lg border border-zinc-300 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
                            >
                              <Pencil className="w-3.5 h-3.5 xl:w-3 xl:h-3" />
                              <span className="hidden xl:inline">Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                clearNotice();
                                setStatusTarget(product);
                              }}
                              aria-label={`${product.isActive ? 'Deactivate' : 'Reactivate'} ${product.name}`}
                              title={product.isActive ? 'Deactivate' : 'Reactivate'}
                              className={`inline-flex items-center gap-1 px-2 xl:px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap ${
                                product.isActive
                                  ? 'border-red-200 bg-red-50/60 text-red-600 hover:bg-red-100'
                                  : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                              }`}
                            >
                              {product.isActive ? (
                                <Ban className="w-3.5 h-3.5 xl:w-3 xl:h-3" />
                              ) : (
                                <RotateCcw className="w-3.5 h-3.5 xl:w-3 xl:h-3" />
                              )}
                              <span className="hidden xl:inline">
                                {product.isActive ? 'Deactivate' : 'Reactivate'}
                              </span>
                            </button>
                          </div>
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

      {statusTarget !== null && (
        <ProductStatusDialog
          product={statusTarget}
          onClose={() => setStatusTarget(null)}
          onDone={handleStatusChanged}
        />
      )}
    </div>
  );
}
