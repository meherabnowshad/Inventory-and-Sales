import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Ban, Loader2, Pencil, Plus, RotateCcw, Search, Truck } from 'lucide-react';
import { SuccessNotice } from '../components/common/SuccessNotice';
import { useNotice } from '../hooks/useNotice';
import { SupplierFormModal } from '../components/suppliers/SupplierFormModal';
import { SupplierStatusDialog } from '../components/suppliers/SupplierStatusDialog';
import { listSuppliers } from '../services/suppliers';
import type { Supplier, SupplierStatusFilter } from '../services/suppliers';

// FR-SUP-03: search by name or phone, paginated on the server
export const PAGE_SIZE = 20;

const STATUS_FILTERS: { value: SupplierStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

// IMS-15. The route is open to Administrator and Store Staff only (the roles that purchase),
// the same roles the IMS-14 API allows, so every action on this page is available to the viewer
export function SuppliersPage() {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [status, setStatus] = useState<SupplierStatusFilter>('all');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [formTarget, setFormTarget] = useState<Supplier | 'new' | null>(null);
  const [statusTarget, setStatusTarget] = useState<Supplier | null>(null);
  const { notice, showNotice, clearNotice } = useNotice();

  // Search after the user stops typing; back to page 1 only when the term really changed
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
    listSuppliers({ q: debouncedSearch || undefined, status, page, size: PAGE_SIZE })
      .then((response) => {
        if (!active) return;
        // This page became empty (e.g. its last supplier was deactivated while a status filter is
        // on) but others still match: go to the new last page instead of showing "no suppliers".
        // Loading stays on, as the page change starts the next request at once
        if (response.items.length === 0 && response.total > 0 && page > 1) {
          setPage(Math.ceil(response.total / PAGE_SIZE));
          return;
        }
        setSuppliers(response.items);
        setTotal(response.total);
        setIsLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError('Could not load suppliers. Please try again.');
        setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedSearch, status, page, reloadKey]);

  const handleSaved = useCallback(
    (message: string) => {
      setFormTarget(null);
      setStatusTarget(null);
      showNotice(message);
      setReloadKey((key) => key + 1);
    },
    [showNotice],
  );

  const hasFilters = debouncedSearch !== '' || status !== 'all';
  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setStatus('all');
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const firstItem = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastItem = Math.min(page * PAGE_SIZE, total);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">Suppliers</h1>
          <p className="text-sm text-zinc-500 mt-1">Manage the suppliers you buy stock from.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            clearNotice();
            setFormTarget('new');
          }}
          className="inline-flex items-center gap-2 px-4 py-2 bg-zinc-900 hover:bg-black text-white rounded-lg text-sm font-semibold shadow-sm"
        >
          <Plus className="w-4 h-4" />
          <span>Add supplier</span>
        </button>
      </div>

      <SuccessNotice message={notice} onDismiss={clearNotice} />

      {/* Filter bar: one row, same height everywhere; labels stay for screen readers only */}
      <div className="bg-white p-3 rounded-xl border border-zinc-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0 basis-full sm:basis-auto">
          <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
            <label htmlFor="supplier-search" className="sr-only">
              Search suppliers
            </label>
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="supplier-search"
              type="search"
              placeholder="Search by name or phone"
              value={search}
              maxLength={120}
              onChange={(event) => {
                clearNotice();
                setSearch(event.target.value);
              }}
              className="w-full pl-9 pr-3 h-9 rounded-lg border border-zinc-300 bg-white text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-800"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 ml-auto">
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
        </div>
      </div>

      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="p-12 flex items-center justify-center gap-2 text-sm text-zinc-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading suppliers...</span>
          </div>
        ) : error ? (
          <div role="alert" className="p-12 text-center space-y-2">
            <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
            <p className="text-sm font-semibold text-zinc-800">{error}</p>
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="mt-2 text-xs font-semibold text-zinc-800 hover:text-black underline"
            >
              Try again
            </button>
          </div>
        ) : suppliers.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Truck className="w-8 h-8 text-zinc-400 mx-auto" />
            <p className="text-sm font-semibold text-zinc-800">
              {hasFilters ? 'No suppliers match your search or filters.' : 'No suppliers yet.'}
            </p>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-2 text-xs font-semibold text-zinc-800 hover:text-black underline"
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
                  <th className="py-3 px-4">Name</th>
                  <th className="py-3 px-4">Contact person</th>
                  <th className="py-3 px-4">Phone</th>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {suppliers.map((supplier) => (
                  <tr key={supplier.id} className="hover:bg-zinc-50/80 transition-colors">
                    <td className="py-3.5 px-4">
                      <span className="font-medium text-zinc-900">{supplier.name}</span>
                      {supplier.address && (
                        <span className="block text-xs text-zinc-500 truncate max-w-xs">
                          {supplier.address}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-zinc-600">{supplier.contactPerson || '-'}</td>
                    <td className="py-3.5 px-4 font-mono text-xs text-zinc-700">
                      {supplier.phone}
                    </td>
                    <td className="py-3.5 px-4 text-zinc-600">{supplier.email || '-'}</td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                          supplier.isActive
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                            : 'bg-zinc-100 text-zinc-600 border border-zinc-300'
                        }`}
                      >
                        {supplier.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            clearNotice();
                            setFormTarget(supplier);
                          }}
                          aria-label={`Edit ${supplier.name}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-300 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            clearNotice();
                            setStatusTarget(supplier);
                          }}
                          aria-label={`${supplier.isActive ? 'Deactivate' : 'Reactivate'} ${supplier.name}`}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold ${
                            supplier.isActive
                              ? 'border-red-200 bg-red-50/60 text-red-600 hover:bg-red-100'
                              : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                          }`}
                        >
                          {supplier.isActive ? (
                            <Ban className="w-3 h-3" />
                          ) : (
                            <RotateCcw className="w-3 h-3" />
                          )}
                          {supplier.isActive ? 'Deactivate' : 'Reactivate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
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

      {formTarget !== null && (
        <SupplierFormModal
          supplier={formTarget === 'new' ? null : formTarget}
          onClose={() => setFormTarget(null)}
          onSaved={handleSaved}
        />
      )}

      {statusTarget !== null && (
        <SupplierStatusDialog
          supplier={statusTarget}
          onClose={() => setStatusTarget(null)}
          onDone={handleSaved}
        />
      )}
    </div>
  );
}
