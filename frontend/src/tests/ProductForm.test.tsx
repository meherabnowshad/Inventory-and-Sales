import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as authContext from '../context/AuthContext';
import { ProductForm, type ProductFormInput } from '../components/products/ProductForm';
import { InventoryPage } from '../pages/InventoryPage';
import { NewProductPage } from '../pages/NewProductPage';
import * as api from '../services/api';
import * as productsApi from '../services/products';
import type { CategoryItem } from '../services/api';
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

const emptyProductPage = { items: [], page: 1, pageSize: 20, total: 0 };

const fieldLabels = {
  sku: /^SKU/,
  name: /^Product name/,
  category: /^Category/,
  purchasePrice: /^Purchase price/,
  sellingPrice: /^Selling price/,
  minimumStock: /^Minimum stock/,
};

function renderProductForm(
  onSave: (input: ProductFormInput) => Promise<Product> = vi
    .fn<(input: ProductFormInput) => Promise<Product>>()
    .mockResolvedValue(product),
) {
  return render(<ProductForm onSave={onSave} />);
}

async function fillValidForm(purchasePrice = '25', sellingPrice = '35') {
  await screen.findByRole('button', { name: 'Save product' });
  fireEvent.change(screen.getByLabelText(fieldLabels.sku), { target: { value: 'KEY-12' } });
  fireEvent.change(screen.getByLabelText(fieldLabels.name), {
    target: { value: 'Keyboard' },
  });
  fireEvent.change(screen.getByLabelText(fieldLabels.category), {
    target: { value: String(activeCategory.id) },
  });
  fireEvent.change(screen.getByLabelText(fieldLabels.purchasePrice), {
    target: { value: purchasePrice },
  });
  fireEvent.change(screen.getByLabelText(fieldLabels.sellingPrice), {
    target: { value: sellingPrice },
  });
  fireEvent.change(screen.getByLabelText(fieldLabels.minimumStock), {
    target: { value: '4' },
  });
}

describe('ProductForm (IMS-11.2)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(productsApi, 'fetchActiveCategories').mockResolvedValue([
      activeCategory,
      inactiveCategory,
    ]);
  });

  it('renders every field from the create DTO and marks them required', async () => {
    renderProductForm();

    await screen.findByRole('button', { name: 'Save product' });
    expect(screen.getByLabelText(fieldLabels.sku)).toBeRequired();
    expect(screen.getByLabelText(fieldLabels.name)).toBeRequired();
    expect(screen.getByLabelText(fieldLabels.category)).toBeRequired();
    expect(screen.getByLabelText(fieldLabels.purchasePrice)).toBeRequired();
    expect(screen.getByLabelText(fieldLabels.sellingPrice)).toBeRequired();
    expect(screen.getByLabelText(fieldLabels.minimumStock)).toBeRequired();
  });

  it('offers active categories only', async () => {
    renderProductForm();

    await screen.findByRole('button', { name: 'Save product' });
    expect(screen.getByRole('option', { name: 'Keyboards' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Inactive category' })).not.toBeInTheDocument();
    expect(productsApi.fetchActiveCategories).toHaveBeenCalledOnce();
  });

  it('shows friendly validation messages for all required fields', async () => {
    const onSave = vi.fn().mockResolvedValue(product);
    renderProductForm(onSave);

    fireEvent.click(await screen.findByRole('button', { name: 'Save product' }));

    expect(await screen.findByText('SKU is required.')).toBeInTheDocument();
    expect(screen.getByText('Product name is required.')).toBeInTheDocument();
    expect(screen.getByText('Category is required.')).toBeInTheDocument();
    expect(
      screen.getByText('Purchase price must be a number with up to 2 decimals.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Selling price must be a number with up to 2 decimals.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Minimum stock must be a whole number, 0 or more.'),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('uses the friendly message when a price has more than two decimal places', async () => {
    renderProductForm();
    await fillValidForm('1.234', '2');

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect(
      await screen.findByText('Purchase price must be a number with up to 2 decimals.'),
    ).toBeInTheDocument();
  });

  it('submits the complete API-compatible payload with prices rounded to two decimals', async () => {
    const onSave = vi.fn().mockResolvedValue(product);
    const onSaved = vi.fn();
    render(<ProductForm onSave={onSave} onSaved={onSaved} />);
    await fillValidForm('25.5', '35');

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        sku: 'KEY-12',
        name: 'Keyboard',
        categoryId: 4,
        purchasePrice: 25.5,
        sellingPrice: 35,
        minStock: 4,
      });
    });
    expect(onSaved).toHaveBeenCalledWith(product);
  });

  it('trims SKU and name but preserves the SKU case in the API payload', async () => {
    const onSave = vi.fn().mockResolvedValue(product);
    renderProductForm(onSave);
    await fillValidForm();
    fireEvent.change(screen.getByLabelText(fieldLabels.sku), {
      target: { value: '  kEy-12  ' },
    });
    fireEvent.change(screen.getByLabelText(fieldLabels.name), {
      target: { value: '  Keyboard  ' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ sku: 'kEy-12', name: 'Keyboard' }),
      );
    });
  });

  it('rejects overlong names with a friendly validation message', async () => {
    const onSave = vi.fn().mockResolvedValue(product);
    renderProductForm(onSave);
    await fillValidForm();
    fireEvent.change(screen.getByLabelText(fieldLabels.name), {
      target: { value: 'n'.repeat(121) },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect(
      await screen.findByText('Product name must be 120 characters or fewer.'),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each([
    ['purchasePrice', '-1'],
    ['sellingPrice', '-1'],
    ['purchasePrice', 'not a price'],
    ['sellingPrice', 'not a price'],
    ['purchasePrice', '0x10'],
    ['sellingPrice', '0x10'],
    ['purchasePrice', '1e3'],
    ['sellingPrice', '1e3'],
    ['purchasePrice', 'Infinity'],
    ['sellingPrice', 'Infinity'],
    ['purchasePrice', 'NaN'],
    ['sellingPrice', 'NaN'],
    ['purchasePrice', '1,000'],
    ['sellingPrice', '1,000'],
    ['purchasePrice', '+5'],
    ['sellingPrice', '+5'],
    ['purchasePrice', '.5'],
    ['sellingPrice', '.5'],
    ['purchasePrice', '12.'],
    ['sellingPrice', '12.'],
    ['purchasePrice', '1.234'],
    ['sellingPrice', '1.234'],
    ['purchasePrice', '12.345'],
    ['sellingPrice', '12.345'],
    ['purchasePrice', '10000000'],
    ['sellingPrice', '10000000'],
  ] as const)('rejects price %s value %s with a friendly message', async (field, value) => {
    const onSave = vi.fn().mockResolvedValue(product);
    renderProductForm(onSave);
    await fillValidForm();
    const label = field === 'purchasePrice' ? fieldLabels.purchasePrice : fieldLabels.sellingPrice;
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    const priceName = field === 'purchasePrice' ? 'Purchase price' : 'Selling price';
    const message =
      value === '-1' || value === '10000000'
        ? `${priceName} must be between 0 and 9,999,999.99.`
        : `${priceName} must be a number with up to 2 decimals.`;
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each([
    ['0x10', 'Minimum stock must be a whole number, 0 or more.'],
    ['1.5', 'Minimum stock must be a whole number, 0 or more.'],
    ['-1', 'Minimum stock must be a whole number, 0 or more.'],
    ['  ', 'Minimum stock must be a whole number, 0 or more.'],
  ])('rejects minimum stock %s with a friendly message', async (value, message) => {
    const onSave = vi.fn().mockResolvedValue(product);
    renderProductForm(onSave);
    await fillValidForm();
    fireEvent.change(screen.getByLabelText(fieldLabels.minimumStock), { target: { value } });

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each(['0.5', '12', '12.5', '12.50'])('accepts price input %s', async (value) => {
    const onSave = vi.fn().mockResolvedValue(product);
    renderProductForm(onSave);
    await fillValidForm(value, '35');

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ purchasePrice: Number(value) }),
      );
    });
  });

  it('accepts a whole-number minimum stock input', async () => {
    const onSave = vi.fn().mockResolvedValue(product);
    renderProductForm(onSave);
    await fillValidForm();
    fireEvent.change(screen.getByLabelText(fieldLabels.minimumStock), { target: { value: '12' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ minStock: 12 }));
    });
  });

  it('shows SKU_TAKEN under the SKU field and keeps entered values', async () => {
    const onSave = vi.fn().mockRejectedValue({
      response: {
        status: 409,
        data: {
          code: 'SKU_TAKEN',
          message: 'A product with this SKU already exists (case is ignored)',
        },
      },
    });
    renderProductForm(onSave);
    await fillValidForm();

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect(
      await screen.findByText('A product with this SKU already exists (case is ignored)'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(fieldLabels.sku)).toHaveValue('KEY-12');
    expect(screen.getByLabelText(fieldLabels.name)).toHaveValue('Keyboard');
  });

  it('asks before saving below-cost products and allows cancellation or confirmation', async () => {
    const onSave = vi.fn().mockResolvedValue(product);
    renderProductForm(onSave);
    await fillValidForm('25.01', '25');

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    expect(await screen.findByText(/Selling price is below purchase price/)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/Selling price is below purchase price/)).not.toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ purchasePrice: 25.01, sellingPrice: 25 }),
    );
  });

  it('does not warn when selling price equals purchase price', async () => {
    const onSave = vi.fn().mockResolvedValue(product);
    renderProductForm(onSave);
    await fillValidForm('25', '25');

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('keeps entered values and shows a general error banner when the API is unavailable', async () => {
    const onSave = vi.fn().mockRejectedValue({
      isAxiosError: true,
      code: 'ERR_NETWORK',
      message: 'Network Error',
    });
    renderProductForm(onSave);
    await fillValidForm();

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(PRODUCT_SAVE_NETWORK_ERROR);
    expect(screen.getByLabelText(fieldLabels.sku)).toHaveValue('KEY-12');
    expect(screen.getByLabelText(fieldLabels.name)).toHaveValue('Keyboard');
  });

  it('disables the submit button while a save is in progress', async () => {
    let resolveSave: (value: Product) => void = () => {};
    const onSave = vi.fn<(input: ProductFormInput) => Promise<Product>>().mockImplementation(
      () =>
        new Promise<Product>((resolve) => {
          resolveSave = resolve;
        }),
    );
    renderProductForm(onSave);
    await fillValidForm();

    const saveButton = screen.getByRole('button', { name: 'Save product' });
    fireEvent.click(saveButton);
    fireEvent.click(saveButton);

    expect(saveButton).toHaveTextContent('Saving...');
    expect(saveButton).toBeDisabled();
    expect(onSave).toHaveBeenCalledTimes(1);
    resolveSave(product);
    await waitFor(() => {
      expect(saveButton).toHaveTextContent('Save product');
      expect(saveButton).toBeEnabled();
    });
  });

  it('disables the form and explains when no active categories exist', async () => {
    vi.mocked(productsApi.fetchActiveCategories).mockResolvedValue([inactiveCategory]);
    renderProductForm();

    expect(
      await screen.findByText(
        'No active categories are available. Create an active category before adding a product.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(fieldLabels.sku)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save product' })).toBeDisabled();
  });

  it('hides the New product button from Sales Staff', () => {
    vi.spyOn(authContext, 'useAuth').mockReturnValue({
      user: { role: 'Sales Staff' },
      hasRole: () => false,
    } as unknown as ReturnType<typeof authContext.useAuth>);
    vi.spyOn(productsApi, 'listProducts').mockResolvedValue(emptyProductPage);
    vi.spyOn(api, 'fetchCategories').mockResolvedValue([]);

    render(
      <MemoryRouter>
        <InventoryPage />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('button', { name: 'New product' })).not.toBeInTheDocument();
  });

  it('returns to the inventory list and shows a success message after creating a product', async () => {
    vi.spyOn(productsApi, 'createProduct').mockResolvedValue(product);
    vi.spyOn(authContext, 'useAuth').mockReturnValue({
      user: { role: 'Administrator' },
      hasRole: () => true,
    } as unknown as ReturnType<typeof authContext.useAuth>);
    vi.spyOn(productsApi, 'listProducts').mockResolvedValue(emptyProductPage);
    vi.spyOn(api, 'fetchCategories').mockResolvedValue([]);
    render(
      <MemoryRouter initialEntries={['/products/new']}>
        <Routes>
          <Route path="/products/new" element={<NewProductPage />} />
          <Route path="/inventory" element={<InventoryPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await fillValidForm();

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }));

    expect(await screen.findByText('Product "Keyboard" created.')).toBeInTheDocument();
  });
});
