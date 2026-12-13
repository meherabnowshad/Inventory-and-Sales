import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { InventoryPage, PAGE_SIZE } from '../pages/InventoryPage';
import { getStockStatus } from '../utils/stock';
import * as authContext from '../context/AuthContext';
import * as api from '../services/api';
import * as productsApi from '../services/products';
import type { CategoryItem } from '../services/api';
import type { ProductListItem, ProductListResponse } from '../services/products';

type UserRole = 'Administrator' | 'Store Staff' | 'Sales Staff';

function mockAuthRole(role: UserRole) {
  vi.mocked(authContext.useAuth).mockReturnValue({
    user: { role },
    hasRole: (allowedRoles: string | string[]) =>
      (Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles]).includes(role),
  } as unknown as ReturnType<typeof authContext.useAuth>);
}

function makeProduct(overrides: Partial<ProductListItem>): ProductListItem {
  return {
    id: 1,
    sku: 'MS-M90',
    name: 'Logitech M90 Mouse',
    categoryId: 1,
    categoryName: 'Mice',
    purchasePrice: '400.00',
    sellingPrice: '500.00',
    minStock: 5,
    stockQty: 40,
    isActive: true,
    lowStock: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    warnings: [],
    ...overrides,
  };
}

const PRODUCTS: ProductListItem[] = [
  makeProduct({ id: 1 }),
  makeProduct({
    id: 2,
    sku: 'CH-20W',
    name: 'USB-C Charger 20 W',
    categoryId: 2,
    categoryName: 'Cables & Chargers',
    sellingPrice: '650.00',
    stockQty: 6,
    minStock: 10,
    lowStock: true,
  }),
  makeProduct({
    id: 3,
    sku: 'KB-031',
    name: 'A4Tech keyboard',
    categoryId: 3,
    categoryName: 'Keyboards',
    sellingPrice: '35.00',
    stockQty: 0,
    minStock: 5,
    lowStock: true,
  }),
];

const CATEGORIES: CategoryItem[] = [
  {
    id: 1,
    name: 'Mice',
    description: null,
    isActive: true,
    productCount: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
  {
    id: 9,
    name: 'Old Stock',
    description: null,
    isActive: false,
    productCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
];

function pageOf(items: ProductListItem[], total = items.length, page = 1): ProductListResponse {
  return { items, page, pageSize: PAGE_SIZE, total };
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

function lastListCall() {
  const calls = vi.mocked(productsApi.listProducts).mock.calls;
  return calls[calls.length - 1][0];
}

describe('InventoryPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(productsApi, 'listProducts').mockResolvedValue(pageOf(PRODUCTS));
    vi.spyOn(api, 'fetchCategories').mockResolvedValue(CATEGORIES);
    vi.spyOn(authContext, 'useAuth');
    mockAuthRole('Administrator');
  });

  it('derives the stock status from stock and the backend lowStock flag', () => {
    expect(getStockStatus(0, true)).toBe('Out of Stock');
    expect(getStockStatus(0, false)).toBe('Out of Stock');
    expect(getStockStatus(-1, false)).toBe('Out of Stock');
    expect(getStockStatus(3, true)).toBe('Low Stock');
    expect(getStockStatus(5, false)).toBe('In Stock');
  });

  it('loads the first page of active products, 20 per page, from the backend', async () => {
    renderInventoryPage();

    expect(await screen.findByText('Logitech M90 Mouse')).toBeInTheDocument();
    expect(productsApi.listProducts).toHaveBeenCalledWith({
      q: undefined,
      categoryId: undefined,
      status: 'active',
      lowStock: undefined,
      page: 1,
      pageSize: 20,
    });
  });

  it('shows current stock and a stock marker for every row', async () => {
    renderInventoryPage();

    const mouseRow = (await screen.findByText('Logitech M90 Mouse')).closest('tr')!;
    expect(within(mouseRow).getByText('40')).toBeInTheDocument();
    expect(within(mouseRow).getByText('In Stock')).toBeInTheDocument();

    const chargerRow = screen.getByText('USB-C Charger 20 W').closest('tr')!;
    expect(within(chargerRow).getByText('6')).toBeInTheDocument();
    expect(within(chargerRow).getByText('Low Stock')).toBeInTheDocument();

    const keyboardRow = screen.getByText('A4Tech keyboard').closest('tr')!;
    expect(within(keyboardRow).getByText('Out of Stock')).toBeInTheDocument();
    expect(within(keyboardRow).getByText('Keyboards')).toBeInTheDocument();
  });

  it('sends the search term to the backend after the user stops typing', async () => {
    renderInventoryPage();
    await screen.findByText('Logitech M90 Mouse');

    fireEvent.change(screen.getByLabelText('Search products'), { target: { value: '  ch-20 ' } });

    await waitFor(() => expect(lastListCall()).toMatchObject({ q: 'ch-20', page: 1 }));
  });

  it('filters by category, listing inactive categories too', async () => {
    renderInventoryPage();
    await screen.findByText('Logitech M90 Mouse');

    const select = screen.getByLabelText('Category');
    expect(
      await within(select).findByRole('option', { name: 'Old Stock (inactive)' }),
    ).toBeInTheDocument();

    fireEvent.change(select, { target: { value: '1' } });

    await waitFor(() => expect(lastListCall()).toMatchObject({ categoryId: 1, page: 1 }));
  });

  it('filters by active state for Administrators and shows a product status column', async () => {
    vi.mocked(productsApi.listProducts).mockResolvedValue(
      pageOf([makeProduct({ id: 7, name: 'Retired Mouse', isActive: false })]),
    );
    renderInventoryPage();
    await screen.findByText('Retired Mouse');
    expect(screen.getByRole('columnheader', { name: 'Product Status' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));

    await waitFor(() => expect(lastListCall()).toMatchObject({ status: 'inactive', page: 1 }));
    expect(await screen.findByRole('columnheader', { name: 'Product Status' })).toBeInTheDocument();
    const row = screen.getByText('Retired Mouse').closest('tr')!;
    expect(within(row).getByText('Inactive')).toBeInTheDocument();
  });

  it('sends the low stock filter', async () => {
    renderInventoryPage();
    await screen.findByText('Logitech M90 Mouse');

    fireEvent.click(screen.getByLabelText('Low stock only'));

    await waitFor(() => expect(lastListCall()).toMatchObject({ lowStock: true, page: 1 }));
  });

  it('starts with "Low stock only" ticked when opened from the Dashboard card (?lowStock=1)', async () => {
    render(
      <MemoryRouter initialEntries={['/inventory?lowStock=1']}>
        <InventoryPage />
      </MemoryRouter>,
    );
    await screen.findByText('Logitech M90 Mouse');

    expect(screen.getByLabelText('Low stock only')).toBeChecked();
    expect(lastListCall()).toMatchObject({ lowStock: true, page: 1 });
  });

  it('pages through results on the server', async () => {
    vi.mocked(productsApi.listProducts).mockResolvedValue(pageOf(PRODUCTS, 45));
    renderInventoryPage();

    expect(await screen.findByText('Showing 1-20 of 45')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ page: 2, pageSize: 20 }));
    expect(await screen.findByText('Showing 21-40 of 45')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Showing 41-45 of 45')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('goes back to page 1 when a filter changes', async () => {
    vi.mocked(productsApi.listProducts).mockResolvedValue(pageOf(PRODUCTS, 45));
    renderInventoryPage();
    await screen.findByText('Showing 1-20 of 45');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ page: 2 }));

    fireEvent.click(screen.getByLabelText('Low stock only'));

    await waitFor(() => expect(lastListCall()).toMatchObject({ page: 1, lowStock: true }));
  });

  it('sends sort and order to the backend and resets to page 1', async () => {
    vi.mocked(productsApi.listProducts).mockResolvedValue(pageOf(PRODUCTS, 45));
    renderInventoryPage();
    await screen.findByText('Showing 1-20 of 45');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ page: 2 }));

    fireEvent.click(screen.getByRole('button', { name: 'Stock' }));

    await waitFor(() =>
      expect(lastListCall()).toMatchObject({ sort: 'stock', order: 'asc', page: 1 }),
    );
  });

  it('sorts from the column headers: ascending, descending, then back to the default order', async () => {
    renderInventoryPage();
    // the table is replaced by a spinner while a request runs, so wait for the header each time
    const header = async (name: string) =>
      (await screen.findByRole('button', { name })).closest('th')!;
    const clickHeader = async (name: string) => {
      const calls = vi.mocked(productsApi.listProducts).mock.calls.length;
      fireEvent.click(await screen.findByRole('button', { name }));
      await waitFor(() =>
        expect(vi.mocked(productsApi.listProducts).mock.calls.length).toBe(calls + 1),
      );
    };
    const expectNeutral = async () => {
      for (const name of ['SKU', 'Product Name', 'Stock']) {
        expect(await header(name)).toHaveAttribute('aria-sort', 'none');
      }
    };

    // default: no column chosen, every header neutral, no sort parameters (backend: name A–Z)
    await expectNeutral();
    expect(lastListCall().sort).toBeUndefined();

    await clickHeader('Stock');
    expect(lastListCall()).toMatchObject({ sort: 'stock', order: 'asc', page: 1 });
    expect(await header('Stock')).toHaveAttribute('aria-sort', 'ascending');

    await clickHeader('Stock');
    expect(lastListCall()).toMatchObject({ sort: 'stock', order: 'desc' });
    expect(await header('Stock')).toHaveAttribute('aria-sort', 'descending');

    await clickHeader('Stock'); // third click: back to the default order
    expect(lastListCall().sort).toBeUndefined();
    expect(lastListCall().order).toBeUndefined();
    await expectNeutral();

    // another column always starts at ascending, and only one column is active
    await clickHeader('Product Name');
    await clickHeader('SKU');
    expect(lastListCall()).toMatchObject({ sort: 'sku', order: 'asc' });
    expect(await header('SKU')).toHaveAttribute('aria-sort', 'ascending');
    expect(await header('Product Name')).toHaveAttribute('aria-sort', 'none');
  });

  it('resets sort to default when clearing filters', async () => {
    renderInventoryPage();
    await screen.findByText('Logitech M90 Mouse');
    fireEvent.click(screen.getByRole('button', { name: 'SKU' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ sort: 'sku', order: 'asc' }));

    // a filter with no results shows the empty state and its "Clear filters" button
    vi.mocked(productsApi.listProducts).mockResolvedValue(pageOf([]));
    fireEvent.click(screen.getByLabelText('Low stock only'));
    expect(
      await screen.findByText('No products match your search or filters.'),
    ).toBeInTheDocument();

    vi.mocked(productsApi.listProducts).mockResolvedValue(pageOf(PRODUCTS));
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => {
      expect(lastListCall().sort).toBeUndefined();
      expect(lastListCall().order).toBeUndefined();
      expect(lastListCall().page).toBe(1);
    });
  });

  it('shows an empty state with a way to clear the filters', async () => {
    vi.mocked(productsApi.listProducts).mockResolvedValue(pageOf([]));
    renderInventoryPage();
    expect(await screen.findByText('No products yet.')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Low stock only'));
    expect(
      await screen.findByText('No products match your search or filters.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({ lowStock: undefined, page: 1 }));
  });

  it('shows an error and retries when the list cannot be loaded', async () => {
    vi.mocked(productsApi.listProducts).mockRejectedValueOnce(new Error('network'));
    renderInventoryPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load products.');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Logitech M90 Mouse')).toBeInTheDocument();
  });

  it('shows the New product button to Administrators and Store Staff', async () => {
    const { rerender } = renderInventoryPage();
    expect(screen.getByRole('button', { name: 'New product' })).toBeInTheDocument();

    mockAuthRole('Store Staff');
    rerender(
      <MemoryRouter>
        <InventoryPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'New product' })).toBeInTheDocument();
    await screen.findByText('Logitech M90 Mouse');
  });

  it('hides New product, Edit and the status filter from Sales Staff and sends no status', async () => {
    mockAuthRole('Sales Staff');
    renderInventoryPage();
    await screen.findByText('Logitech M90 Mouse');

    expect(screen.queryByRole('button', { name: 'New product' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^(Deactivate|Reactivate) / }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Filter by status' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Product Status' })).not.toBeInTheDocument();
    expect(lastListCall().status).toBeUndefined();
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
    await screen.findByText('Logitech M90 Mouse');
  });

  it('hides the success notice when the user searches or closes it', async () => {
    const notice = 'Product "Keyboard" created.';
    const renderWithNotice = () =>
      render(
        <MemoryRouter initialEntries={[{ pathname: '/inventory', state: { notice } }]}>
          <InventoryPage />
        </MemoryRouter>,
      );

    const { unmount } = renderWithNotice();
    expect(await screen.findByRole('status')).toHaveTextContent(notice);
    fireEvent.change(screen.getByLabelText('Search products'), { target: { value: 'key' } });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Search products')).toHaveValue('key');
    unmount();

    renderWithNotice();
    expect(await screen.findByRole('status')).toHaveTextContent(notice);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it.each(['Administrator', 'Store Staff'] as const)(
    'shows product Edit actions to %s and navigates to the edit route',
    async (role) => {
      mockAuthRole(role);
      renderInventoryPage();
      await screen.findByText('Logitech M90 Mouse');

      expect(screen.getAllByRole('button', { name: /^Edit / })).toHaveLength(3);
      fireEvent.click(screen.getByRole('button', { name: 'Edit Logitech M90 Mouse' }));

      expect(screen.getByText(/^\/products\/1\/edit$/)).toBeInTheDocument();
    },
  );

  describe('Deactivate / Reactivate from the list (FR-PRD-05)', () => {
    it.each(['Administrator', 'Store Staff'] as const)(
      '%s deactivates a product after confirmation; the list reloads with a notice',
      async (role) => {
        mockAuthRole(role);
        const update = vi
          .spyOn(productsApi, 'updateProduct')
          .mockResolvedValue({} as productsApi.Product);
        renderInventoryPage();
        await screen.findByText('Logitech M90 Mouse');

        fireEvent.click(screen.getByRole('button', { name: 'Deactivate Logitech M90 Mouse' }));
        expect(
          screen.getByText(/cannot be used in new sales or purchase orders/),
        ).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));

        expect(
          await screen.findByText('Product "Logitech M90 Mouse" deactivated.'),
        ).toBeInTheDocument();
        expect(update).toHaveBeenCalledWith(1, { isActive: false });
        expect(productsApi.listProducts).toHaveBeenCalledTimes(2);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      },
    );

    it('reactivates an inactive product', async () => {
      vi.mocked(productsApi.listProducts).mockResolvedValue(
        pageOf([makeProduct({ id: 5, name: 'Old Mouse', isActive: false })]),
      );
      const update = vi
        .spyOn(productsApi, 'updateProduct')
        .mockResolvedValue({} as productsApi.Product);
      renderInventoryPage();
      await screen.findByText('Old Mouse');

      fireEvent.click(screen.getByRole('button', { name: 'Reactivate Old Mouse' }));
      fireEvent.click(screen.getByRole('button', { name: 'Reactivate' }));

      expect(await screen.findByText('Product "Old Mouse" reactivated.')).toBeInTheDocument();
      expect(update).toHaveBeenCalledWith(5, { isActive: true });
    });

    it('cancel closes the dialog without a request', async () => {
      const update = vi.spyOn(productsApi, 'updateProduct');
      renderInventoryPage();
      await screen.findByText('Logitech M90 Mouse');

      fireEvent.click(screen.getByRole('button', { name: 'Deactivate Logitech M90 Mouse' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(update).not.toHaveBeenCalled();
    });

    it('explains a refused reactivation when the category is inactive, and keeps the dialog open', async () => {
      vi.mocked(productsApi.listProducts).mockResolvedValue(
        pageOf([makeProduct({ id: 5, name: 'Old Mouse', isActive: false })]),
      );
      vi.spyOn(productsApi, 'updateProduct').mockRejectedValue(
        Object.assign(new Error('Request failed'), {
          isAxiosError: true,
          response: { status: 422, data: { code: 'CATEGORY_INACTIVE', message: 'inactive' } },
        }),
      );
      renderInventoryPage();
      await screen.findByText('Old Mouse');

      fireEvent.click(screen.getByRole('button', { name: 'Reactivate Old Mouse' }));
      fireEvent.click(screen.getByRole('button', { name: 'Reactivate' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(/inactive category/);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.queryByText(/reactivated\./)).not.toBeInTheDocument();
    });
  });

  describe('Phones (below 768px): cards and a Sort by dropdown', () => {
    let changeListener: (() => void) | null = null;
    let isWide = false;

    beforeEach(() => {
      isWide = false;
      changeListener = null;
      vi.stubGlobal(
        'matchMedia',
        vi.fn((query: string) => ({
          media: query,
          get matches() {
            return isWide;
          },
          addEventListener: (_type: string, listener: () => void) => {
            changeListener = listener;
          },
          removeEventListener: vi.fn(),
        })),
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('shows one card per product instead of the table', async () => {
      renderInventoryPage();

      const list = await screen.findByRole('list', { name: 'Products' });
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      const cards = within(list).getAllByRole('listitem');
      expect(cards).toHaveLength(3);

      const mouseCard = cards[0];
      expect(within(mouseCard).getByText('MS-M90')).toBeInTheDocument();
      expect(within(mouseCard).getByText('Active')).toBeInTheDocument();
      expect(within(mouseCard).getByText('Logitech M90 Mouse')).toBeInTheDocument();
      expect(within(mouseCard).getByText('Mice')).toBeInTheDocument();
      expect(within(mouseCard).getByText('BDT 500.00')).toBeInTheDocument();
      expect(within(mouseCard).getByText('(min 5)')).toBeInTheDocument();
      expect(within(mouseCard).getByText('In Stock')).toBeInTheDocument();
      expect(
        within(mouseCard).getByRole('button', { name: 'Edit Logitech M90 Mouse' }),
      ).toBeInTheDocument();
      expect(
        within(mouseCard).getByRole('button', { name: 'Deactivate Logitech M90 Mouse' }),
      ).toBeInTheDocument();

      expect(within(cards[1]).getByText('Low Stock')).toBeInTheDocument();
      expect(within(cards[2]).getByText('Out of Stock')).toBeInTheDocument();
    });

    it('Deactivate on a card opens the same confirm dialog', async () => {
      renderInventoryPage();
      await screen.findByRole('list', { name: 'Products' });

      fireEvent.click(screen.getByRole('button', { name: 'Deactivate Logitech M90 Mouse' }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('Sales Staff cards have no action buttons and no product status badge', async () => {
      mockAuthRole('Sales Staff');
      renderInventoryPage();

      const list = await screen.findByRole('list', { name: 'Products' });
      expect(within(list).queryByRole('button')).not.toBeInTheDocument();
      expect(within(list).queryByText('Active')).not.toBeInTheDocument();
    });

    it('the Sort by dropdown sorts through the backend, and Sort by resets to the default order', async () => {
      renderInventoryPage();
      await screen.findByRole('list', { name: 'Products' });
      const sort = screen.getByLabelText('Sort by');
      expect(sort).toHaveValue('');
      expect(lastListCall()).not.toHaveProperty('sort');

      fireEvent.change(sort, { target: { value: 'stock:desc' } });
      await waitFor(() =>
        expect(lastListCall()).toMatchObject({ sort: 'stock', order: 'desc', page: 1 }),
      );

      fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: '' } });
      await waitFor(() => expect(lastListCall()).not.toHaveProperty('sort'));
    });

    it('keeps the chosen sort when the screen grows to the table, and shows it in the header', async () => {
      renderInventoryPage();
      await screen.findByRole('list', { name: 'Products' });
      fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'name:desc' } });
      await waitFor(() => expect(lastListCall()).toMatchObject({ sort: 'name', order: 'desc' }));

      isWide = true;
      act(() => changeListener?.());

      expect(await screen.findByRole('table')).toBeInTheDocument();
      expect(screen.queryByLabelText('Sort by')).not.toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: /Product Name/ })).toHaveAttribute(
        'aria-sort',
        'descending',
      );
    });
  });

  it('has no Sort by dropdown on wider screens (the table headers sort)', async () => {
    renderInventoryPage();
    await screen.findByRole('table');
    expect(screen.queryByLabelText('Sort by')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Products' })).not.toBeInTheDocument();
  });
});
