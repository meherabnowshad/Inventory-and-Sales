import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGE_SIZE, StockListPage } from '../pages/StockListPage';
import * as authContext from '../context/AuthContext';
import * as api from '../services/api';
import * as inventoryApi from '../services/inventory';
import type { CategoryItem } from '../services/api';
import type { StockListItem, StockListResponse } from '../services/inventory';

vi.mock('../context/AuthContext', () => ({
  useAuth: vi.fn(),
}));
vi.mock('../services/api', () => ({
  fetchCategories: vi.fn(),
}));
vi.mock('../services/inventory', () => ({
  listStock: vi.fn(),
}));

type UserRole = 'Administrator' | 'Store Staff' | 'Sales Staff';

function mockRole(role: UserRole) {
  vi.mocked(authContext.useAuth).mockReturnValue({
    user: { id: 1, name: 'Test User', username: 'test', email: 't@test.local', role },
    hasRole: (allowed: string | string[]) =>
      (Array.isArray(allowed) ? allowed : [allowed]).includes(role),
  } as unknown as ReturnType<typeof authContext.useAuth>);
}

const CATEGORIES: CategoryItem[] = [
  { id: 1, name: 'Keyboards', isActive: true } as CategoryItem,
  { id: 2, name: 'Mice', isActive: true } as CategoryItem,
  { id: 3, name: 'Old Cables', isActive: false } as CategoryItem,
];

const STOCK_ITEMS: StockListItem[] = [
  {
    id: 1,
    sku: 'KB-K120',
    name: 'Logitech K120 Keyboard',
    categoryId: 1,
    categoryName: 'Keyboards',
    stockQty: 50,
    minStock: 10,
    lowStock: false,
    lastMovementAt: '2026-12-30T10:15:00.000Z',
    stockValue: '35000.00',
    isActive: true,
  },
  {
    id: 2,
    sku: 'CH-20W',
    name: 'USB-C Charger 20 W',
    categoryId: 2,
    categoryName: 'Mice',
    stockQty: 4,
    minStock: 10,
    lowStock: true,
    lastMovementAt: null,
    stockValue: '1800.00',
    isActive: true,
  },
  {
    id: 3,
    sku: 'CL-001',
    name: 'Cola Can',
    categoryId: 2,
    categoryName: 'Mice',
    stockQty: 0,
    minStock: 5,
    lowStock: true,
    lastMovementAt: null,
    stockValue: '0.00',
    isActive: true,
  },
];

function mockStockResponse(items = STOCK_ITEMS, total = items.length): StockListResponse {
  return { items, page: 1, pageSize: PAGE_SIZE, total };
}

function setDesktopMatch(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <StockListPage />
    </MemoryRouter>,
  );
}

describe('StockListPage (IMS-26)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setDesktopMatch(true);
    mockRole('Administrator');
    vi.mocked(api.fetchCategories).mockResolvedValue(CATEGORIES);
    vi.mocked(inventoryApi.listStock).mockResolvedValue(mockStockResponse());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders quantity, threshold, stock value, last movement, and status badges for Administrator', async () => {
    renderPage();

    expect(await screen.findByText('Logitech K120 Keyboard')).toBeInTheDocument();
    expect(screen.getByText('KB-K120')).toBeInTheDocument();
    expect(screen.getByText('BDT 35,000.00')).toBeInTheDocument();
    expect(screen.getByText('In Stock')).toBeInTheDocument();
    expect(screen.getByText('Low Stock')).toBeInTheDocument();
    expect(screen.getByText('Out of Stock')).toBeInTheDocument();
    expect(screen.getByText('Showing 1-3 of 3')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
    expect(api.fetchCategories).toHaveBeenCalledWith('all');
  });

  it('hides stock value, product status column, and status toggle from Sales Staff', async () => {
    mockRole('Sales Staff');
    vi.mocked(inventoryApi.listStock).mockResolvedValue(
      mockStockResponse(STOCK_ITEMS.map(({ stockValue: _sv, isActive: _ia, ...rest }) => rest)),
    );

    renderPage();

    expect(await screen.findByText('Logitech K120 Keyboard')).toBeInTheDocument();
    expect(screen.queryByText('Stock value')).not.toBeInTheDocument();
    expect(screen.queryByText('Product status')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: /filter by product status/i }),
    ).not.toBeInTheDocument();
    expect(inventoryApi.listStock).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'active', page: 1, pageSize: PAGE_SIZE }),
    );
    expect(api.fetchCategories).toHaveBeenCalledWith('active');
  });

  it('debounces search input and applies category and low-stock filters', async () => {
    vi.useFakeTimers();
    renderPage();
    await act(async () => {
      await Promise.resolve();
    });

    const search = screen.getByLabelText(/search stock by product name or sku/i);
    fireEvent.change(search, { target: { value: '  k120  ' } });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });

    expect(inventoryApi.listStock).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'k120', page: 1 }),
    );

    fireEvent.change(screen.getByLabelText(/filter by category/i), { target: { value: '1' } });
    await act(async () => {
      await Promise.resolve();
    });
    expect(inventoryApi.listStock).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'k120', categoryId: 1, page: 1 }),
    );

    fireEvent.click(screen.getByLabelText(/low stock only/i));
    await act(async () => {
      await Promise.resolve();
    });
    expect(inventoryApi.listStock).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'k120', categoryId: 1, lowStock: true, page: 1 }),
    );
  });

  it('shows empty state with Clear filters and recovers from load errors with Try again', async () => {
    vi.mocked(inventoryApi.listStock).mockResolvedValueOnce(mockStockResponse([], 0));
    renderPage();

    expect(
      await screen.findByText('No products match your search or filters.'),
    ).toBeInTheDocument();

    vi.mocked(inventoryApi.listStock).mockRejectedValueOnce(new Error('Network error'));
    fireEvent.click(screen.getByLabelText(/low stock only/i));
    expect(
      await screen.findByText('Could not load the stock list. Please try again.'),
    ).toBeInTheDocument();

    vi.mocked(inventoryApi.listStock).mockResolvedValueOnce(mockStockResponse());
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor(() => {
      expect(screen.getByText('Logitech K120 Keyboard')).toBeInTheDocument();
    });
  });

  it('renders mobile cards when viewport is narrower than md', async () => {
    setDesktopMatch(false);
    renderPage();

    expect(await screen.findByText('Logitech K120 Keyboard')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getAllByText('Available qty').length).toBe(3);
  });

  it('ignores stale out-of-order responses so older data never overwrites newer filters', async () => {
    let resolveSlow!: (value: StockListResponse) => void;
    let resolveFast!: (value: StockListResponse) => void;

    const slowPromise = new Promise<StockListResponse>((resolve) => {
      resolveSlow = resolve;
    });
    const fastPromise = new Promise<StockListResponse>((resolve) => {
      resolveFast = resolve;
    });

    vi.mocked(inventoryApi.listStock)
      .mockResolvedValueOnce(mockStockResponse())
      .mockReturnValueOnce(slowPromise)
      .mockReturnValueOnce(fastPromise);

    renderPage();
    expect(await screen.findByText('Logitech K120 Keyboard')).toBeInTheDocument();

    // Trigger slow request ("All" status, no lowStock filter).
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    // Trigger newer request ("Low stock only").
    fireEvent.click(screen.getByLabelText(/low stock only/i));

    // Newer response arrives first with only low-stock item.
    await act(async () => {
      resolveFast(mockStockResponse([STOCK_ITEMS[1]], 1));
    });
    expect(await screen.findByText('USB-C Charger 20 W')).toBeInTheDocument();
    expect(screen.queryByText('Logitech K120 Keyboard')).not.toBeInTheDocument();

    // Stale response arrives later with the In Stock item and must be ignored.
    await act(async () => {
      resolveSlow(mockStockResponse([STOCK_ITEMS[0]], 1));
    });
    expect(screen.getByText('USB-C Charger 20 W')).toBeInTheDocument();
    expect(screen.queryByText('Logitech K120 Keyboard')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/low stock only/i)).toBeChecked();
  });

  it('marks inactive categories with (inactive) in the category dropdown', async () => {
    renderPage();

    expect(
      await screen.findByRole('option', { name: 'Old Cables (inactive)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Keyboards' })).toBeInTheDocument();
  });

  it('sets aria-pressed on the status filter buttons', async () => {
    renderPage();
    await screen.findByText('Logitech K120 Keyboard');

    const activeBtn = screen.getByRole('button', { name: 'Active' });
    const inactiveBtn = screen.getByRole('button', { name: 'Inactive' });
    const allBtn = screen.getByRole('button', { name: 'All' });

    expect(activeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(inactiveBtn).toHaveAttribute('aria-pressed', 'false');
    expect(allBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(allBtn);
    await waitFor(() => {
      expect(allBtn).toHaveAttribute('aria-pressed', 'true');
    });
    expect(activeBtn).toHaveAttribute('aria-pressed', 'false');
    expect(inactiveBtn).toHaveAttribute('aria-pressed', 'false');
  });

  it('jumps back to the last real page when total shrinks while on a higher page', async () => {
    vi.mocked(inventoryApi.listStock)
      .mockResolvedValueOnce({
        items: STOCK_ITEMS,
        page: 1,
        pageSize: PAGE_SIZE,
        total: 45,
      })
      .mockResolvedValueOnce({
        items: STOCK_ITEMS,
        page: 2,
        pageSize: PAGE_SIZE,
        total: 45,
      })
      .mockResolvedValueOnce({
        items: [],
        page: 3,
        pageSize: PAGE_SIZE,
        total: 25,
      })
      .mockResolvedValueOnce({
        items: [STOCK_ITEMS[0]],
        page: 2,
        pageSize: PAGE_SIZE,
        total: 25,
      });

    renderPage();
    await screen.findByText('Page 1 of 3');

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Page 2 of 3');

    // Moving to page 3 receives empty items with total=25, so the page clamps to page 2.
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByText('Logitech K120 Keyboard')).toBeInTheDocument();
    expect(screen.queryByText('No products match your search or filters.')).not.toBeInTheDocument();
    expect(inventoryApi.listStock).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2, pageSize: PAGE_SIZE }),
    );
  });
});
