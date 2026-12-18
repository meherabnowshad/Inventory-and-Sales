import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomersPage, PAGE_SIZE } from '../pages/CustomersPage';
import * as customersApi from '../services/customers';
import type { Customer, CustomerListResponse } from '../services/customers';

function makeCustomer(overrides: Partial<Customer>): Customer {
  return {
    id: 1,
    name: 'Karim Uddin',
    phone: '01711000001',
    email: 'karim@example.com',
    address: 'Mirpur, Dhaka',
    isWalkIn: false,
    isActive: true,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

const CUSTOMERS = [
  makeCustomer({ id: 1 }),
  makeCustomer({
    id: 2,
    name: 'Old Buyer',
    phone: '01911000002',
    email: null,
    address: null,
    isActive: false,
  }),
  makeCustomer({
    id: 3,
    name: 'Walk-in customer',
    phone: null,
    email: null,
    address: null,
    isWalkIn: true,
  }),
];

function pageOf(items: Customer[], total = items.length): CustomerListResponse {
  return { items, page: 1, size: PAGE_SIZE, total };
}

function lastListCall() {
  const calls = vi.mocked(customersApi.listCustomers).mock.calls;
  return calls[calls.length - 1][0];
}

describe('CustomersPage (IMS-17)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(customersApi, 'listCustomers').mockResolvedValue(pageOf(CUSTOMERS));
  });

  it('loads the first page of all customers, 20 per page', async () => {
    render(<CustomersPage />);

    expect(await screen.findByText('Karim Uddin')).toBeInTheDocument();
    expect(customersApi.listCustomers).toHaveBeenCalledWith({
      q: undefined,
      status: 'all',
      sort: 'name',
      page: 1,
      size: 20,
    });
  });

  it('shows phone, email and status, with a dash for empty fields', async () => {
    render(<CustomersPage />);

    const first = (await screen.findByText('Karim Uddin')).closest('tr')!;
    expect(within(first).getByText('01711000001')).toBeInTheDocument();
    expect(within(first).getByText('karim@example.com')).toBeInTheDocument();
    expect(within(first).getByText('Active')).toBeInTheDocument();

    const second = screen.getByText('Old Buyer').closest('tr')!;
    expect(within(second).getAllByText('-')).toHaveLength(1);
    expect(within(second).getByText('Inactive')).toBeInTheDocument();
    expect(within(second).getByRole('button', { name: 'Reactivate Old Buyer' })).toBeVisible();
  });

  it('labels the walk-in customer and gives it no buttons', async () => {
    render(<CustomersPage />);

    const row = (await screen.findByText('Walk-in customer')).closest('tr')!;
    expect(within(row).getByText('Walk-in')).toBeInTheDocument();
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
  });

  it('lets a long name and email wrap so the Actions column stays in view', async () => {
    const longName = `QA-LONGNAME-${'x'.repeat(100)}`;
    const longEmail = `${'e'.repeat(60)}@${'d'.repeat(60)}.example.com`;
    vi.mocked(customersApi.listCustomers).mockResolvedValue(
      pageOf([makeCustomer({ id: 9, name: longName, email: longEmail })]),
    );
    render(<CustomersPage />);

    const row = (await screen.findByText(longName)).closest('tr') as HTMLElement;
    const cells = within(row).getAllByRole('cell');

    // Name and email may break anywhere, even without spaces; the buttons never shrink
    expect(cells[0]).toHaveClass('[overflow-wrap:anywhere]');
    expect(cells[2]).toHaveClass('[overflow-wrap:anywhere]');
    expect(cells[4]).toHaveClass('whitespace-nowrap');
  });

  it('searches on the server after typing stops', async () => {
    render(<CustomersPage />);
    await screen.findByText('Karim Uddin');

    fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: ' 0171 ' } });

    await waitFor(() => expect(lastListCall()).toMatchObject({ q: '0171', page: 1 }));
  });

  it('filters by status', async () => {
    render(<CustomersPage />);
    await screen.findByText('Karim Uddin');

    fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));

    await waitFor(() => expect(lastListCall()).toMatchObject({ status: 'inactive', page: 1 }));
  });

  it('sorts by name A-Z first and switches to newest first, back on page 1', async () => {
    vi.mocked(customersApi.listCustomers).mockResolvedValue(pageOf(CUSTOMERS, 45));
    render(<CustomersPage />);
    await screen.findByText('Showing 1-20 of 45');
    const sortBy = screen.getByLabelText('Sort by') as HTMLSelectElement;
    expect(sortBy.value).toBe('name');
    expect(within(sortBy).getByRole('option', { name: 'Name (A-Z)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('Showing 21-40 of 45');
    fireEvent.change(sortBy, { target: { value: 'newest' } });

    await waitFor(() => expect(lastListCall()).toMatchObject({ sort: 'newest', page: 1 }));

    // The chosen sort stays when the status filter or the page changes
    fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));
    await waitFor(() =>
      expect(lastListCall()).toMatchObject({ sort: 'newest', status: 'inactive', page: 1 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ sort: 'newest', status: 'all' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ sort: 'newest', page: 2 }));
  });

  it('pages through results on the server', async () => {
    vi.mocked(customersApi.listCustomers).mockResolvedValue(pageOf(CUSTOMERS, 45));
    render(<CustomersPage />);

    expect(await screen.findByText('Showing 1-20 of 45')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));

    await waitFor(() => expect(lastListCall()).toMatchObject({ page: 2, size: 20 }));
    expect(await screen.findByText('Showing 21-40 of 45')).toBeInTheDocument();
  });

  it('shows an empty state with a way to clear the filters', async () => {
    vi.mocked(customersApi.listCustomers).mockResolvedValue(pageOf([]));
    render(<CustomersPage />);
    expect(await screen.findByText('No customers yet.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Active' }));
    expect(
      await screen.findByText('No customers match your search or filters.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ status: 'all', page: 1 }));
  });

  it('shows an error and retries', async () => {
    vi.mocked(customersApi.listCustomers).mockRejectedValueOnce(new Error('network'));
    render(<CustomersPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load customers.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Karim Uddin')).toBeInTheDocument();
  });

  it('opens the add form and reloads the list with a notice after saving', async () => {
    vi.spyOn(customersApi, 'createCustomer').mockResolvedValue(
      makeCustomer({ id: 4, name: 'New Buyer' }),
    );
    render(<CustomersPage />);
    await screen.findByText('Karim Uddin');

    fireEvent.click(screen.getByRole('button', { name: 'Add customer' }));
    fireEvent.change(screen.getByLabelText(/^Customer name/), { target: { value: 'New Buyer' } });
    fireEvent.change(screen.getByLabelText(/^Phone/), { target: { value: '01711000004' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Customer "New Buyer" added.');
    expect(customersApi.listCustomers).toHaveBeenCalledTimes(2);
  });

  it('opens the edit form filled with the customer', async () => {
    render(<CustomersPage />);
    await screen.findByText('Karim Uddin');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Karim Uddin' }));

    expect(screen.getByRole('heading', { name: 'Edit customer' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Phone/)).toHaveValue('01711000001');
  });

  it.each([
    ['Deactivate', 'Karim Uddin', 1, false, 'deactivated'],
    ['Reactivate', 'Old Buyer', 2, true, 'reactivated'],
  ])('%s asks first, then saves only isActive', async (action, name, id, isActive, done) => {
    const update = vi
      .spyOn(customersApi, 'updateCustomer')
      .mockResolvedValue(makeCustomer({ id, name, isActive }));
    render(<CustomersPage />);
    await screen.findByText(name);

    fireEvent.click(screen.getByRole('button', { name: `${action} ${name}` }));
    expect(screen.getByRole('dialog', { name: `${action} customer?` })).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: action }));

    expect(await screen.findByRole('status')).toHaveTextContent(`Customer "${name}" ${done}.`);
    expect(update).toHaveBeenCalledWith(id, { isActive });
  });

  it('keeps the dialog open with an error when deactivating fails', async () => {
    vi.spyOn(customersApi, 'updateCustomer').mockRejectedValue(new Error('network'));
    render(<CustomersPage />);
    await screen.findByText('Karim Uddin');

    fireEvent.click(screen.getByRole('button', { name: 'Deactivate Karim Uddin' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not deactivate the customer. Please try again.',
    );
  });
});
