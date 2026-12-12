import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Ban, Loader2, Pencil, Plus, RotateCcw, Search, Users } from 'lucide-react';
import { SuccessNotice } from '../components/common/SuccessNotice';
import { useNotice } from '../hooks/useNotice';
import { StaffConfirmDialog } from '../components/staff/StaffConfirmDialog';
import { StaffFormModal } from '../components/staff/StaffFormModal';
import { useAuth } from '../context/AuthContext';
import { fetchStaff, StaffStatusFilter, StaffUser } from '../services/api';
import { UserRole } from '../types/auth';

const PAGE_SIZE = 20;
const ROLES: UserRole[] = ['Administrator', 'Sales Staff', 'Store Staff'];
const FILTERS: { value: StaffStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];
const OWN_ACCOUNT_ERROR = 'You cannot change your own role or deactivate your own account.';

export function StaffPage() {
  const { user } = useAuth();
  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [role, setRole] = useState<UserRole | ''>('');
  const [status, setStatus] = useState<StaffStatusFilter>('all');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formTarget, setFormTarget] = useState<StaffUser | 'new' | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<StaffUser | null>(null);
  const { notice, showNotice, clearNotice } = useNotice();
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError(null);
    fetchStaff({
      q: debouncedSearch,
      role: role || undefined,
      status,
      page,
      size: PAGE_SIZE,
    })
      .then((response) => {
        if (active) {
          setStaff(response.items);
          setTotal(response.total);
        }
      })
      .catch(() => {
        if (active) setError('Could not load staff. Please try again.');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedSearch, role, status, page, reloadKey]);

  const handleSaved = useCallback(
    (message: string) => {
      setFormTarget(null);
      showNotice(message);
      setReloadKey((key) => key + 1);
    },
    [showNotice],
  );

  const handleConfirmed = useCallback(
    (message: string) => {
      setConfirmTarget(null);
      showNotice(message);
      setReloadKey((key) => key + 1);
    },
    [showNotice],
  );

  const totalPages = Math.ceil(total / PAGE_SIZE);
  const firstItem = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastItem = Math.min(page * PAGE_SIZE, total);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 tracking-tight">Staff</h1>
          <p className="text-sm text-zinc-500 mt-1">Manage staff accounts and roles.</p>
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
          <span>Add Staff</span>
        </button>
      </div>

      <SuccessNotice message={notice} onDismiss={clearNotice} />

      {/* Filter bar: one row, same height everywhere; labels stay for screen readers only */}
      <div className="bg-white p-3 rounded-xl border border-zinc-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0 basis-full sm:basis-auto">
          <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
            <label htmlFor="staff-search" className="sr-only">
              Search staff
            </label>
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="staff-search"
              type="search"
              placeholder="Search name, username, or email"
              value={search}
              onChange={(event) => {
                clearNotice();
                setSearch(event.target.value);
              }}
              className="w-full pl-9 pr-3 h-9 rounded-lg border border-zinc-300 bg-white text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-800"
            />
          </div>
          <div className="w-full sm:w-48">
            <label htmlFor="staff-role-filter" className="sr-only">
              Filter by role
            </label>
            <select
              id="staff-role-filter"
              value={role}
              onChange={(event) => {
                clearNotice();
                setRole(event.target.value as UserRole | '');
                setPage(1);
              }}
              className="w-full px-3 h-9 rounded-lg border border-zinc-300 bg-white text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-800"
            >
              <option value="">All roles</option>
              {ROLES.map((staffRole) => (
                <option key={staffRole} value={staffRole}>
                  {staffRole}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 ml-auto">
          <div
            role="group"
            aria-label="Filter by status"
            className="inline-flex h-9 items-center rounded-lg border border-zinc-300 bg-white p-0.5"
          >
            {FILTERS.map((filter) => (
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
            <span>Loading staff...</span>
          </div>
        ) : error ? (
          <div role="alert" className="p-12 text-center space-y-2">
            <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
            <p className="text-sm font-semibold text-zinc-800">{error}</p>
          </div>
        ) : staff.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Users className="w-8 h-8 text-zinc-400 mx-auto" />
            <p className="text-sm font-semibold text-zinc-800">No staff match your search.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-zinc-100/80 text-zinc-700 border-b border-zinc-200 text-xs uppercase font-semibold">
                <tr>
                  <th className="py-3 px-4">Name</th>
                  <th className="py-3 px-4">Username</th>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {staff.map((member) => {
                  const isOwnAccount = String(user?.id) === String(member.id);
                  return (
                    <tr key={member.id} className="hover:bg-zinc-50/80 transition-colors">
                      <td className="py-3.5 px-4 font-medium text-zinc-900">{member.name}</td>
                      <td className="py-3.5 px-4 text-zinc-600">{member.username}</td>
                      <td className="py-3.5 px-4 text-zinc-600">{member.email}</td>
                      <td className="py-3.5 px-4 text-zinc-600">{member.role}</td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                            member.isActive
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                              : 'bg-zinc-100 text-zinc-600 border border-zinc-300'
                          }`}
                        >
                          {member.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              clearNotice();
                              setFormTarget(member);
                            }}
                            aria-label={`Edit ${member.name}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-300 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              clearNotice();
                              setConfirmTarget(member);
                            }}
                            aria-label={`${
                              member.isActive ? 'Deactivate' : 'Reactivate'
                            } ${member.name}`}
                            title={isOwnAccount && member.isActive ? OWN_ACCOUNT_ERROR : undefined}
                            disabled={isOwnAccount && member.isActive}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                              member.isActive
                                ? 'border-red-200 bg-red-50/60 text-red-600 hover:bg-red-100'
                                : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                            }`}
                          >
                            {member.isActive ? (
                              <Ban className="w-3 h-3" />
                            ) : (
                              <RotateCcw className="w-3 h-3" />
                            )}
                            {member.isActive ? 'Deactivate' : 'Reactivate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!isLoading && !error && (
          <div className="flex items-center justify-between border-t border-zinc-200 px-4 py-3 text-sm text-zinc-600">
            <span>
              Showing {firstItem}-{lastItem} of {total}
            </span>
            <div className="flex items-center gap-2">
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
        <StaffFormModal
          staff={formTarget === 'new' ? null : formTarget}
          isOwnAccount={formTarget !== 'new' && String(user?.id) === String(formTarget.id)}
          onClose={() => setFormTarget(null)}
          onSaved={handleSaved}
        />
      )}

      {confirmTarget !== null && (
        <StaffConfirmDialog
          staff={confirmTarget}
          onClose={() => setConfirmTarget(null)}
          onDone={handleConfirmed}
        />
      )}
    </div>
  );
}
