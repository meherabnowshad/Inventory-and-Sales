import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { InventoryPage } from '../pages/InventoryPage';
import { getStockStatus } from '../utils/stock';
import * as authContext from '../context/AuthContext';
import * as api from '../services/api';

type UserRole = 'Administrator' | 'Store Staff' | 'Sales Staff';

function mockAuthRole(role: UserRole) {
  vi.mocked(authContext.useAuth).mockReturnValue({
    user: { role },
    hasRole: (allowedRoles: string | string[]) =>
      (Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles]).includes(role),
  } as unknown as ReturnType<typeof authContext.useAuth>);
}

function renderInventoryPage() {
  return render(
    <MemoryRouter>
      <CurrentPath />
      <InventoryPage />
    </MemoryRouter>,
  );
}

function CurrentPath() {
  const location = useLocation();
  return <output>{location.pathname}</output>;
}

function CurrentState() {
  const location = useLocation();
  return <output aria-label="router-state">{location.state === null ? 'empty' : 'set'}</output>;
}

describe('InventoryPage Component & Logic', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, 'fetchProducts').mockResolvedValue([]);
    vi.spyOn(authContext, 'useAuth');
    mockAuthRole('Administrator');
  });

  it('correctly derives stock status based on stock and minStock thresholds', () => {
    expect(getStockStatus(0, 5)).toBe('Out of Stock');
    expect(getStockStatus(-1, 5)).toBe('Out of Stock');
    expect(getStockStatus(3, 5)).toBe('Low Stock');
    expect(getStockStatus(5, 5)).toBe('Low Stock');
    expect(getStockStatus(6, 5)).toBe('In Stock');
    expect(getStockStatus(50, 10)).toBe('In Stock');
  });

  it('renders products table and filters items by search query', () => {
    renderInventoryPage();

    expect(screen.getByText(/Wireless Barcode Scanner/i)).toBeInTheDocument();
    expect(screen.getByText(/Thermal Receipt Printer/i)).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/search by sku/i);
    fireEvent.change(searchInput, { target: { value: 'Thermal' } });

    expect(screen.getByText(/Thermal Receipt Printer/i)).toBeInTheDocument();
    expect(screen.queryByText(/Wireless Barcode Scanner/i)).not.toBeInTheDocument();
  });

  it('displays empty state when no product matches search', () => {
    renderInventoryPage();

    const searchInput = screen.getByPlaceholderText(/search by sku/i);
    fireEvent.change(searchInput, { target: { value: 'NonExistentProduct12345' } });

    expect(screen.getByText(/No matching products found/i)).toBeInTheDocument();
  });

  it('shows the New product button to Administrators and Store Staff', () => {
    const { rerender } = renderInventoryPage();
    expect(screen.getByRole('button', { name: 'New product' })).toBeInTheDocument();

    mockAuthRole('Store Staff');
    rerender(
      <MemoryRouter>
        <InventoryPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'New product' })).toBeInTheDocument();
  });

  it('does not show the New product button to Sales Staff', () => {
    mockAuthRole('Sales Staff');
    renderInventoryPage();

    expect(screen.queryByRole('button', { name: 'New product' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
  });

  it('keeps a success notice visible after clearing it from history state', async () => {
    const notice = 'Product "Keyboard" created.';
    const renderWithState = (state: unknown) =>
      render(
        <MemoryRouter initialEntries={[{ pathname: '/inventory', search: '?page=1', state }]}>
          <CurrentState />
          <InventoryPage />
        </MemoryRouter>,
      );
    const { unmount } = renderWithState({ notice });

    expect(await screen.findByText(notice)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText('router-state')).toHaveTextContent('empty');
    });

    unmount();
    renderWithState(null);

    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });

  it('does not show a success notice when history state is empty', () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: '/inventory', state: null }]}>
        <InventoryPage />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it.each(['Administrator', 'Store Staff'] as const)(
    'shows product Edit actions to %s and navigates to the edit route',
    (role) => {
      mockAuthRole(role);
      renderInventoryPage();

      expect(screen.getAllByRole('button', { name: /^Edit / })).toHaveLength(4);
      const editButton = screen.getByRole('button', { name: 'Edit Wireless Barcode Scanner' });
      fireEvent.click(editButton);

      expect(screen.getByText(/^\/products\/1\/edit$/)).toBeInTheDocument();
    },
  );
});
