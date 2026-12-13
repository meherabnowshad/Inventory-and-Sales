import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGE_SIZE, SuppliersPage } from '../pages/SuppliersPage';
import * as suppliersApi from '../services/suppliers';
import type { Supplier, SupplierListResponse } from '../services/suppliers';

function makeSupplier(overrides: Partial<Supplier>): Supplier {
  return {
    id: 1,
    name: 'Rahman Traders',
    contactPerson: 'Karim',
    phone: '01811000001',
    email: 'rahman@example.com',
    address: 'Mirpur, Dhaka',
    isActive: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const SUPPLIERS = [
  makeSupplier({ id: 1 }),
  makeSupplier({
    id: 2,
    name: 'Tech Source BD',
    contactPerson: null,
    phone: '01911000002',
    email: null,
    address: null,
    isActive: false,
  }),
];

function pageOf(items: Supplier[], total = items.length): SupplierListResponse {
  return { items, page: 1, size: PAGE_SIZE, total };
}

function lastListCall() {
  const calls = vi.mocked(suppliersApi.listSuppliers).mock.calls;
  return calls[calls.length - 1][0];
}

describe('SuppliersPage (IMS-15)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(suppliersApi, 'listSuppliers').mockResolvedValue(pageOf(SUPPLIERS));
  });

  it('loads the first page of all suppliers, 20 per page', async () => {
    render(<SuppliersPage />);

    expect(await screen.findByText('Rahman Traders')).toBeInTheDocument();
    expect(suppliersApi.listSuppliers).toHaveBeenCalledWith({
      q: undefined,
      status: 'all',
      page: 1,
      size: 20,
    });
  });

  it('shows contact, phone, email and status, with a dash for empty optional fields', async () => {
    render(<SuppliersPage />);

    const first = (await screen.findByText('Rahman Traders')).closest('tr')!;
    expect(within(first).getByText('01811000001')).toBeInTheDocument();
    expect(within(first).getByText('rahman@example.com')).toBeInTheDocument();
    expect(within(first).getByText('Active')).toBeInTheDocument();

    const second = screen.getByText('Tech Source BD').closest('tr')!;
    expect(within(second).getAllByText('-')).toHaveLength(2);
    expect(within(second).getByText('Inactive')).toBeInTheDocument();
    expect(within(second).getByRole('button', { name: 'Reactivate Tech Source BD' })).toBeVisible();
  });

  it('searches by name or phone on the server after typing stops', async () => {
    render(<SuppliersPage />);
    await screen.findByText('Rahman Traders');

    fireEvent.change(screen.getByLabelText('Search suppliers'), { target: { value: ' 0181 ' } });

    await waitFor(() => expect(lastListCall()).toMatchObject({ q: '0181', page: 1 }));
  });

  it('filters by status', async () => {
    render(<SuppliersPage />);
    await screen.findByText('Rahman Traders');

    fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));

    await waitFor(() => expect(lastListCall()).toMatchObject({ status: 'inactive', page: 1 }));
  });

  it('pages through results on the server', async () => {
    vi.mocked(suppliersApi.listSuppliers).mockResolvedValue(pageOf(SUPPLIERS, 45));
    render(<SuppliersPage />);

    expect(await screen.findByText('Showing 1-20 of 45')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ page: 2, size: 20 }));
    expect(await screen.findByText('Showing 21-40 of 45')).toBeInTheDocument();
  });

  it('shows an empty state with a way to clear the filters', async () => {
    vi.mocked(suppliersApi.listSuppliers).mockResolvedValue(pageOf([]));
    render(<SuppliersPage />);
    expect(await screen.findByText('No suppliers yet.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Active' }));
    expect(
      await screen.findByText('No suppliers match your search or filters.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ status: 'all', page: 1 }));
  });

  it('shows an error and retries', async () => {
    vi.mocked(suppliersApi.listSuppliers).mockRejectedValueOnce(new Error('network'));
    render(<SuppliersPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load suppliers.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Rahman Traders')).toBeInTheDocument();
  });

  it('opens the add form and reloads the list with a notice after saving', async () => {
    vi.spyOn(suppliersApi, 'createSupplier').mockResolvedValue(
      makeSupplier({ id: 3, name: 'New Co' }),
    );
    render(<SuppliersPage />);
    await screen.findByText('Rahman Traders');

    fireEvent.click(screen.getByRole('button', { name: 'Add supplier' }));
    fireEvent.change(screen.getByLabelText(/^Supplier name/), { target: { value: 'New Co' } });
    fireEvent.change(screen.getByLabelText(/^Phone/), { target: { value: '01711000003' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Supplier "New Co" added.');
    expect(suppliersApi.listSuppliers).toHaveBeenCalledTimes(2);
  });

  it('opens the edit form filled with the supplier', async () => {
    render(<SuppliersPage />);
    await screen.findByText('Rahman Traders');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Rahman Traders' }));

    expect(screen.getByRole('heading', { name: 'Edit supplier' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Phone/)).toHaveValue('01811000001');
  });

  it('moves to the new last page when the current page becomes empty after a change', async () => {
    // Active filter, page 3 of 3 holds one supplier; deactivating it leaves 40 active suppliers
    const list = vi.mocked(suppliersApi.listSuppliers);
    list.mockImplementation(async (params) => {
      if (params.page === 1) return { items: SUPPLIERS, page: 1, size: PAGE_SIZE, total: 41 };
      if (params.page === 2) return { items: SUPPLIERS, page: 2, size: PAGE_SIZE, total: 41 };
      return { items: [SUPPLIERS[0]], page: 3, size: PAGE_SIZE, total: 41 };
    });
    vi.spyOn(suppliersApi, 'updateSupplier').mockResolvedValue(makeSupplier({ isActive: false }));
    render(<SuppliersPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Next page' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Showing 41-41 of 41')).toBeInTheDocument();

    // After the change the API has 40 suppliers: page 3 is empty, page 2 is the last one
    list.mockImplementation(async (params) =>
      params.page === 3
        ? { items: [], page: 3, size: PAGE_SIZE, total: 40 }
        : { items: SUPPLIERS, page: params.page, size: PAGE_SIZE, total: 40 },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate Rahman Traders' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));

    expect(await screen.findByText('Showing 21-40 of 40')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(lastListCall()).toMatchObject({ page: 2 });
    expect(screen.queryByText(/No suppliers match/)).not.toBeInTheDocument();
  });

  it('deactivates a supplier after confirmation', async () => {
    vi.spyOn(suppliersApi, 'updateSupplier').mockResolvedValue(makeSupplier({ isActive: false }));
    render(<SuppliersPage />);
    await screen.findByText('Rahman Traders');

    fireEvent.click(screen.getByRole('button', { name: 'Deactivate Rahman Traders' }));
    expect(
      screen.getByText(/cannot be chosen for new purchase orders; its old orders stay readable/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Supplier "Rahman Traders" deactivated.',
    );
    expect(suppliersApi.updateSupplier).toHaveBeenCalledWith(1, { isActive: false });
  });

  it('hides the success message when the user searches, without losing the search', async () => {
    vi.spyOn(suppliersApi, 'updateSupplier').mockResolvedValue(makeSupplier({ isActive: false }));
    render(<SuppliersPage />);
    await screen.findByText('Rahman Traders');
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate Rahman Traders' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    expect(await screen.findByRole('status')).toHaveTextContent('deactivated');

    fireEvent.change(screen.getByLabelText('Search suppliers'), { target: { value: 'Tech' } });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Search suppliers')).toHaveValue('Tech');
  });

  it('hides the success message on a status filter change, and the close button keeps the filters', async () => {
    vi.spyOn(suppliersApi, 'updateSupplier').mockResolvedValue(makeSupplier({ isActive: false }));
    render(<SuppliersPage />);
    await screen.findByText('Rahman Traders');

    fireEvent.click(screen.getByRole('button', { name: 'Deactivate Rahman Traders' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    await screen.findByRole('status');
    fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await waitFor(() => expect(lastListCall()).toMatchObject({ status: 'inactive' }));

    fireEvent.click(screen.getByRole('button', { name: 'Reactivate Tech Source BD' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reactivate' }));
    await screen.findByRole('status');
    const callsBefore = vi.mocked(suppliersApi.listSuppliers).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }));

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inactive' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(vi.mocked(suppliersApi.listSuppliers).mock.calls.length).toBe(callsBefore); // no reload
  });

  it('reactivates an inactive supplier', async () => {
    vi.spyOn(suppliersApi, 'updateSupplier').mockResolvedValue(makeSupplier({ id: 2 }));
    render(<SuppliersPage />);
    await screen.findByText('Tech Source BD');

    fireEvent.click(screen.getByRole('button', { name: 'Reactivate Tech Source BD' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reactivate' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Supplier "Tech Source BD" reactivated.',
    );
    expect(suppliersApi.updateSupplier).toHaveBeenCalledWith(2, { isActive: true });
  });

  it('keeps the dialog open with an error when deactivating fails', async () => {
    vi.spyOn(suppliersApi, 'updateSupplier').mockRejectedValue(new Error('network'));
    render(<SuppliersPage />);
    await screen.findByText('Rahman Traders');

    fireEvent.click(screen.getByRole('button', { name: 'Deactivate Rahman Traders' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not deactivate the supplier. Please try again.',
    );
  });
});
