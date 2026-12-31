import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Loader2,
  PackageCheck,
  PackageSearch,
  RotateCcw,
  Search,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { MD_UP_QUERY, useMediaQuery } from '../hooks/useMediaQuery';
import { fetchCategories } from '../services/api';
import type { CategoryItem } from '../services/api';
import { listStock } from '../services/inventory';
import type { StockListItem, StockStatusFilter } from '../services/inventory';
import { getStockStatus } from '../utils/stock';
import type { StockStatus } from '../utils/stock';

export const PAGE_SIZE = 20;

const STATUS_FILTERS: { value: StockStatusFilter; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'all', label: 'All' },
];

const LAST_MOVEMENT_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatLastMovement(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return LAST_MOVEMENT_FORMATTER.format(date);
}

function formatStockValue(value?: string): string {
  if (value === undefined) return '—';
  const parsed = Number(value);
  if (Number.isNaN(parsed)) return value;
  return `BDT ${parsed.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function StockStatusBadge({ status }: { status: StockStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${
        status === 'In Stock'
          ? 'bg-zinc-100 text-zinc-800 border border-zinc-300'
          : status === 'Low Stock'
            ? 'bg-amber-50 text-amber-800 border border-amber-300'
            : 'bg-rose-50 text-rose-800 border border-rose-300'
      }`}
    >
      {status === 'In Stock' && <PackageCheck className="w-3 h-3 text-zinc-600" />}
      {status === 'Low Stock' && <AlertCircle className="w-3 h-3 text-amber-600" />}
      {status === 'Out of Stock' && <AlertTriangle className="w-3 h-3 text-rose-600" />}
      {status}
    </span>
  );
}

function ProductStatusBadge({ isActive }: { isActive: boolean }) {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${
        isActive
          ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
          : 'bg-zinc-100 text-zinc-600 border border-zinc-300'
      }`}
    >
      {isActive ? 'Active' : 'Inactive'}
    </span>
  );
}

// IMS-26 | FR-INV-02: Read-only current stock list backed by GET /api/inventory/stock (IMS-25).
// All 3 roles can view stock; stockValue and Active/Inactive status are visible to Administrator
// and Store Staff only so Sales Staff cannot derive purchase prices.
export function StockListPage() {
  const { user } = useAuth();
  const canSeeManagingFields = user?.role === 'Administrator' || user?.role === 'Store Staff';
  const isDesktop = useMediaQuery(MD_UP_QUERY);

  const [items, setItems] = useState<StockListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>('active');
  const [categories, setCategories] = useState<CategoryItem[]>([]);

  // Debounce search so typing doesn't trigger a request on every keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const trimmed = searchInput.trim();
      setSearchQuery((prev) => {
        if (prev !== trimmed) setPage(1);
        return trimmed;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    fetchCategories(canSeeManagingFields ? 'all' : 'active')
      .then((list) => {
        if (active) setCategories(list);
      })
      .catch(() => {
        // Keep the filter usable with "All categories" if category loading fails.
      });
    return () => {
      active = false;
    };
  }, [canSeeManagingFields]);

  useEffect(() => {
    let active = true;
    let redirected = false;
    setLoading(true);
    setError(null);

    listStock({
      q: searchQuery || undefined,
      categoryId: categoryId ? Number(categoryId) : undefined,
      lowStock: lowStockOnly || undefined,
      status: canSeeManagingFields ? statusFilter : 'active',
      page,
      pageSize: PAGE_SIZE,
    })
      .then((response) => {
        if (!active) return;
        // If total shrank while on a later page, jump back to the last real page
        // instead of showing an empty result with no pagination controls.
        if (response.items.length === 0 && response.total > 0 && page > 1) {
          redirected = true;
          setPage(Math.ceil(response.total / PAGE_SIZE));
          return;
        }
        setItems(response.items);
        setTotal(response.total);
      })
      .catch(() => {
        if (active) setError('Could not load the stock list. Please try again.');
      })
      .finally(() => {
        if (active && !redirected) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [searchQuery, categoryId, lowStockOnly, canSeeManagingFields, statusFilter, page, reloadKey]);

  const hasFilters =
    searchInput.trim().length > 0 ||
    categoryId !== '' ||
    lowStockOnly ||
    (canSeeManagingFields && statusFilter !== 'active');

  const clearFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setCategoryId('');
    setLowStockOnly(false);
    setStatusFilter('active');
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const startIndex = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endIndex = Math.min(total, page * PAGE_SIZE);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">Stock list</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Current available stock, low-stock thresholds, and last movement date.
          </p>
        </div>
      </div>

      {/* Filters bar */}
      <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              maxLength={120}
              placeholder="Search by product name or SKU"
              aria-label="Search stock by product name or SKU"
              className="w-full rounded-lg border border-zinc-300 pl-9 pr-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-800"
            />
          </div>

          <select
            value={categoryId}
            onChange={(event) => {
              setCategoryId(event.target.value);
              setPage(1);
            }}
            aria-label="Filter by category"
            className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-800 md:w-56"
          >
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.id} value={String(category.id)}>
                {category.isActive ? category.name : `${category.name} (inactive)`}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {canSeeManagingFields && (
              <div
                role="group"
                aria-label="Filter by product status"
                className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5"
              >
                {STATUS_FILTERS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={statusFilter === option.value}
                    onClick={() => {
                      setStatusFilter(option.value);
                      setPage(1);
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      statusFilter === option.value
                        ? 'bg-white text-zinc-900 shadow-sm border border-zinc-200'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}

            <label className="inline-flex items-center gap-2 text-sm text-zinc-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={lowStockOnly}
                onChange={(event) => {
                  setLowStockOnly(event.target.checked);
                  setPage(1);
                }}
                className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-800"
              />
              <span>Low stock only</span>
            </label>
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear filters</span>
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <p>{error}</p>
          <button
            type="button"
            onClick={() => setReloadKey((count) => count + 1)}
            className="inline-flex items-center justify-center rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 cursor-pointer"
          >
            Try again
          </button>
        </div>
      )}

      {!error && loading && (
        <div
          role="status"
          className="rounded-xl border border-zinc-200 bg-white p-10 flex items-center justify-center gap-2 text-sm text-zinc-600 shadow-sm"
        >
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>Loading stock list…</span>
        </div>
      )}

      {!error && !loading && items.length === 0 && (
        <div className="rounded-xl border border-zinc-200 bg-white p-10 text-center shadow-sm space-y-3">
          <PackageSearch className="w-8 h-8 text-zinc-400 mx-auto" aria-hidden="true" />
          <p className="text-sm font-medium text-zinc-900">
            No products match your search or filters.
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear filters</span>
            </button>
          )}
        </div>
      )}

      {!error && !loading && items.length > 0 && (
        <div className="rounded-xl border border-zinc-200 bg-white shadow-sm overflow-hidden">
          {isDesktop ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 bg-zinc-50 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3 text-right">Available qty</th>
                    <th className="px-4 py-3 text-right">Threshold</th>
                    <th className="px-4 py-3">Stock status</th>
                    {canSeeManagingFields && <th className="px-4 py-3 text-right">Stock value</th>}
                    <th className="px-4 py-3">Last movement</th>
                    {canSeeManagingFields && <th className="px-4 py-3">Product status</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 text-sm">
                  {items.map((item) => {
                    const status = getStockStatus(item.stockQty, item.lowStock);
                    return (
                      <tr key={item.id} className="hover:bg-zinc-50/70 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-medium text-zinc-900">{item.name}</div>
                          <div className="text-xs text-zinc-500">{item.sku}</div>
                        </td>
                        <td className="px-4 py-3 text-zinc-600">{item.categoryName}</td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-zinc-900">
                          {item.stockQty}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                          {item.minStock}
                        </td>
                        <td className="px-4 py-3">
                          <StockStatusBadge status={status} />
                        </td>
                        {canSeeManagingFields && (
                          <td className="px-4 py-3 text-right tabular-nums text-zinc-800 whitespace-nowrap">
                            {formatStockValue(item.stockValue)}
                          </td>
                        )}
                        <td className="px-4 py-3 text-zinc-600 whitespace-nowrap">
                          {formatLastMovement(item.lastMovementAt)}
                        </td>
                        {canSeeManagingFields && (
                          <td className="px-4 py-3">
                            <ProductStatusBadge isActive={item.isActive ?? true} />
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="divide-y divide-zinc-200">
              {items.map((item) => {
                const status = getStockStatus(item.stockQty, item.lowStock);
                return (
                  <div key={item.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-zinc-900 truncate">{item.name}</p>
                        <p className="text-xs text-zinc-500">
                          {item.sku} · {item.categoryName}
                        </p>
                      </div>
                      <StockStatusBadge status={status} />
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs text-zinc-600">
                      <div>
                        <span className="text-zinc-400 block">Available qty</span>
                        <span className="font-semibold text-zinc-900 tabular-nums">
                          {item.stockQty}
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-400 block">Threshold</span>
                        <span className="font-medium text-zinc-700 tabular-nums">
                          {item.minStock}
                        </span>
                      </div>
                      {canSeeManagingFields && (
                        <div>
                          <span className="text-zinc-400 block">Stock value</span>
                          <span className="font-medium text-zinc-800 tabular-nums">
                            {formatStockValue(item.stockValue)}
                          </span>
                        </div>
                      )}
                      <div>
                        <span className="text-zinc-400 block">Last movement</span>
                        <span className="text-zinc-700">
                          {formatLastMovement(item.lastMovementAt)}
                        </span>
                      </div>
                    </div>
                    {canSeeManagingFields && (
                      <div>
                        <ProductStatusBadge isActive={item.isActive ?? true} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-zinc-200 px-4 py-3 text-xs text-zinc-600 bg-zinc-50/50">
            <span>
              Showing {startIndex}-{endIndex} of {total}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Previous
              </button>
              <span className="text-zinc-500">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
