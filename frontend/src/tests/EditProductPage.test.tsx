import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as authContext from '../context/AuthContext';
import { ProtectedRoute } from '../components/auth/ProtectedRoute';
import { EditProductPage } from '../pages/EditProductPage';
import * as api from '../services/api';
import type { CategoryItem } from '../services/api';
import * as productsApi from '../services/products';
import type { Product } from '../services/products';
import { PRODUCT_SAVE_NETWORK_ERROR } from '../utils/apiErrors';

const activeCategory: CategoryItem = {
  id: 4,
  name: 'Keyboards',
  description: null,
  isActive: true,
  productCount: 0,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
};

const inactiveCategory: CategoryItem = {
  ...activeCategory,
  id: 9,
  name: 'Inactive category',
  isActive: false,
};

const otherInactiveCategory: CategoryItem = {
  ...inactiveCategory,
  id: 10,
  name: 'Other inactive category',
};

const product: Product = {
  id: 12,
  sku: 'KEY-12',
  name: 'Keyboard',
  categoryId: activeCategory.id,
  purchasePrice: '25.00',
  sellingPrice: '35.00',
  minStock: 4,
  stockQty: 0,
  isActive: true,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  warnings: [],
};

const labels = {
  sku: /^SKU/,
  name: /^Product name/,
  category: /^Category/,
  purchasePrice: /^Purchase price/,
  sellingPrice: /^Selling price/,
  minimumStock: /^Minimum stock/,
};

function mockAuthRole(role: 'Administrator' | 'Store Staff' | 'Sales Staff') {
  vi.spyOn(authContext, 'useAuth').mockReturnValue({
    user: {
      id: 1,
      name: 'Test User',
      username: 'test',
      email: 'test@example.com',
      role,
    },
    isAuthenticated: true,
    isLoading: false,
    token: 'test-token',
    logout: vi.fn(),
    login: vi.fn(),
    hasRole: (roles: string | string[]) => (Array.isArray(roles) ? roles : [roles]).includes(role),
  } as unknown as ReturnType<typeof authContext.useAuth>);
}

function InventoryNotice() {
  const location = useLocation();
  return <p>{location.state?.notice ?? 'Inventory'}</p>;
}

function renderEditPage({ protectedRoute = false } = {}) {
  return render(
    <MemoryRouter initialEntries={['/products/12/edit']}>
      <Routes>
        {protectedRoute ? (
          <Route element={<ProtectedRoute allowedRoles={['Administrator', 'Store Staff']} />}>
            <Route path="/products/:id/edit" element={<EditProductPage />} />
          </Route>
        ) : (
          <Route path="/products/:id/edit" element={<EditProductPage />} />
        )}
        <Route path="/inventory" element={<InventoryNotice />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('EditProductPage (IMS-11.3)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(productsApi, 'getProduct').mockResolvedValue(product);
    vi.spyOn(productsApi, 'updateProduct').mockResolvedValue(product);
    vi.spyOn(productsApi, 'fetchActiveCategories').mockResolvedValue([activeCategory]);
    vi.spyOn(api, 'fetchCategories').mockResolvedValue([
      activeCategory,
      inactiveCategory,
      otherInactiveCategory,
    ]);
  });

  it('loads the product and pre-fills every field with formatted prices', async () => {
    renderEditPage();

    expect(await screen.findByLabelText(labels.sku)).toHaveValue('KEY-12');
    expect(screen.getByLabelText(labels.name)).toHaveValue('Keyboard');
    await screen.findByRole('option', { name: activeCategory.name });
    expect(screen.getByLabelText(labels.category)).toHaveValue(String(activeCategory.id));
    expect(screen.getByLabelText(labels.purchasePrice)).toHaveValue('25.00');
    expect(screen.getByLabelText(labels.sellingPrice)).toHaveValue('35.00');
    expect(screen.getByLabelText(labels.minimumStock)).toHaveValue('4');
    expect(screen.getByRole('checkbox', { name: 'Active' })).toBeChecked();
  });

  it('sends only changed fields and returns to inventory with a success notice', async () => {
    const updated = { ...product, name: 'Mechanical Keyboard' };
    vi.mocked(productsApi.updateProduct).mockResolvedValue(updated);
    renderEditPage();

    fireEvent.change(await screen.findByLabelText(labels.name), {
      target: { value: 'Mechanical Keyboard' },
    });
    await screen.findByRole('option', { name: activeCategory.name });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(productsApi.updateProduct).toHaveBeenCalledWith(12, { name: 'Mechanical Keyboard' });
    });
    expect(await screen.findByText('Product "Mechanical Keyboard" updated.')).toBeInTheDocument();
  });

  it('shows no changes without calling the update API', async () => {
    renderEditPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('No changes to save')).toBeInTheDocument();
    expect(productsApi.updateProduct).not.toHaveBeenCalled();
  });

  it('shows SKU_LOCKED under SKU and restores the original SKU', async () => {
    vi.mocked(productsApi.updateProduct).mockRejectedValue({
      response: {
        status: 422,
        data: {
          code: 'SKU_LOCKED',
          message: 'The SKU cannot change once the product has a stock movement',
        },
      },
    });
    renderEditPage();

    fireEvent.change(await screen.findByLabelText(labels.sku), {
      target: { value: 'KEY-NEW' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(
      await screen.findByText("SKU can't be changed after stock has moved."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(labels.sku)).toHaveValue('KEY-12');
  });

  it('shows SKU_TAKEN under the SKU field', async () => {
    vi.mocked(productsApi.updateProduct).mockRejectedValue({
      response: {
        status: 409,
        data: { code: 'SKU_TAKEN', message: 'A product with this SKU already exists' },
      },
    });
    renderEditPage();

    fireEvent.change(await screen.findByLabelText(labels.sku), {
      target: { value: 'DUPLICATE' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('A product with this SKU already exists')).toBeInTheDocument();
    expect(screen.getByLabelText(labels.sku)).toHaveValue('DUPLICATE');
  });

  it('keeps edited values and shows a clear message when the save has no response', async () => {
    vi.mocked(productsApi.updateProduct).mockRejectedValue({
      isAxiosError: true,
      code: 'ERR_NETWORK',
      message: 'Network Error',
    });
    renderEditPage();

    fireEvent.change(await screen.findByLabelText(labels.name), {
      target: { value: 'Changed name' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(PRODUCT_SAVE_NETWORK_ERROR);
    expect(screen.getByLabelText(labels.name)).toHaveValue('Changed name');
  });

  it('offers the current inactive category but no other inactive categories', async () => {
    vi.mocked(productsApi.getProduct).mockResolvedValue({
      ...product,
      categoryId: inactiveCategory.id,
    });
    renderEditPage();

    const categorySelect = await screen.findByLabelText(labels.category);
    expect(
      screen.getByRole('option', { name: 'Inactive category (inactive)' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: 'Other inactive category (inactive)' }),
    ).not.toBeInTheDocument();
    expect(categorySelect).toHaveValue(String(inactiveCategory.id));
  });

  it('shows the required message for CATEGORY_INACTIVE', async () => {
    vi.mocked(productsApi.updateProduct).mockRejectedValue({
      response: {
        status: 422,
        data: {
          code: 'CATEGORY_INACTIVE',
          field: 'categoryId',
          message: 'Category 4 is inactive',
        },
      },
    });
    vi.mocked(productsApi.getProduct).mockResolvedValue({
      ...product,
      categoryId: inactiveCategory.id,
    });
    renderEditPage();

    fireEvent.change(await screen.findByLabelText(labels.category), {
      target: { value: String(activeCategory.id) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(
      await screen.findByText('This category is inactive. Choose an active category to save.'),
    ).toBeInTheDocument();
  });

  it('shows below-cost notice on load without prompting for an unrelated edit', async () => {
    vi.mocked(productsApi.getProduct).mockResolvedValue({
      ...product,
      purchasePrice: '40.00',
      warnings: [
        { code: 'SELLING_BELOW_PURCHASE', message: 'Selling price is below purchase price' },
      ],
    });
    renderEditPage();

    expect(await screen.findByText('Selling price is below purchase price.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(labels.name), { target: { value: 'New name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(productsApi.updateProduct).toHaveBeenCalledWith(12, { name: 'New name' }),
    );
    expect(screen.queryByRole('button', { name: 'Save anyway' })).not.toBeInTheDocument();
  });

  it('confirms only a price change that results in selling below purchase', async () => {
    const belowCostProduct = {
      ...product,
      purchasePrice: '40.00',
      warnings: [
        {
          code: 'SELLING_BELOW_PURCHASE' as const,
          message: 'Selling price is below purchase price',
        },
      ],
    };
    vi.mocked(productsApi.updateProduct).mockResolvedValue(belowCostProduct);
    renderEditPage();

    fireEvent.change(await screen.findByLabelText(labels.purchasePrice), {
      target: { value: '40' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByRole('button', { name: 'Save anyway' })).toBeInTheDocument();
    expect(productsApi.updateProduct).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => {
      expect(productsApi.updateProduct).toHaveBeenCalledWith(12, { purchasePrice: 40 });
    });
  });

  it('sends isActive only when the Active toggle changes', async () => {
    renderEditPage();

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Active' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(productsApi.updateProduct).toHaveBeenCalledWith(12, { isActive: false });
    });
  });

  it('shows a not-found state for a 404 product', async () => {
    vi.mocked(productsApi.getProduct).mockRejectedValue({ response: { status: 404 } });
    renderEditPage();

    expect(await screen.findByRole('heading', { name: 'Product not found' })).toBeInTheDocument();
    expect(await screen.findByText('Product not found.')).toBeInTheDocument();
  });

  it('shows a generic load error for other API failures', async () => {
    vi.mocked(productsApi.getProduct).mockRejectedValue(new Error('Network unavailable'));
    renderEditPage();

    expect(
      await screen.findByText('Could not load product. Please try again.'),
    ).toBeInTheDocument();
  });

  it('shows a clear message if the product is removed before saving', async () => {
    vi.mocked(productsApi.updateProduct).mockRejectedValue({
      response: { status: 404, data: { message: 'Product 12 not found' } },
    });
    renderEditPage();

    fireEvent.change(await screen.findByLabelText(labels.name), {
      target: { value: 'Changed name' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(
      await screen.findByText('This product no longer exists. Return to inventory.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(labels.name)).toHaveValue('Changed name');
  });

  it('blocks Sales Staff from the edit route', async () => {
    mockAuthRole('Sales Staff');
    renderEditPage({ protectedRoute: true });

    expect(await screen.findByRole('heading', { name: 'Access Denied' })).toBeInTheDocument();
    expect(productsApi.getProduct).not.toHaveBeenCalled();
  });

  it('shows a clear message when the API returns FORBIDDEN_ROLE', async () => {
    vi.mocked(productsApi.updateProduct).mockRejectedValue({
      response: {
        status: 403,
        data: { code: 'FORBIDDEN_ROLE', message: 'Forbidden resource' },
      },
    });
    renderEditPage();

    fireEvent.change(await screen.findByLabelText(labels.name), {
      target: { value: 'Changed name' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText("You don't have permission to do this.")).toBeInTheDocument();
  });
});
