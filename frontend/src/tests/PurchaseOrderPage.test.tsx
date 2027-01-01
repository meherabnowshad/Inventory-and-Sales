import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PurchaseOrderPage } from '../pages/PurchaseOrderPage';
import * as productsApi from '../services/products';
import * as purchaseOrdersApi from '../services/purchaseOrders';
import type { PurchaseOrder } from '../services/purchaseOrders';
import * as suppliersApi from '../services/suppliers';

// IMS-20: the purchase order screen, create mode (/purchase-orders/new)

const CREATED: PurchaseOrder = {
  id: 7,
  poNumber: 'PO-2026-000777',
  status: 'DRAFT',
  supplier: { id: 1, name: 'Tech Source BD' },
  orderDate: '2026-12-28',
  expectedDate: null,
  total: '1400.00',
  receivedBy: null,
  receivedAt: null,
  createdAt: '2026-12-28T10:00:00.000Z',
  updatedAt: '2026-12-28T10:00:00.000Z',
  allowedNextStatuses: ['ORDERED', 'CANCELLED'],
  lines: [],
};

function httpError(status: number, data: unknown): AxiosError {
  const error = new AxiosError('request failed');
  error.response = { status, data } as AxiosError['response'];
  return error;
}

// Stands in for the order page of Task 7: shows where the user landed and the notice sent along
function Opened() {
  const { pathname, state } = useLocation();
  return (
    <div>
      Opened {pathname} {(state as { notice?: string } | null)?.notice}
    </div>
  );
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/purchase-orders/new']}>
      <Routes>
        <Route path="/purchase-orders/new" element={<PurchaseOrderPage />} />
        <Route path="/purchase-orders/:id" element={<Opened />} />
      </Routes>
    </MemoryRouter>,
  );
}

const line = (n: number) => screen.getByRole('group', { name: `Line ${n}` });
const supplierField = () => screen.getByRole('combobox', { name: 'Supplier' });

async function chooseSupplier() {
  fireEvent.click(supplierField());
  fireEvent.click(await screen.findByRole('option', { name: /Tech Source BD/ }));
}

async function chooseProduct(n: number) {
  fireEvent.click(within(line(n)).getByRole('combobox', { name: 'Product' }));
  fireEvent.click(await screen.findByRole('option', { name: /A4Tech OP-720/ }));
}

function fill(n: number, quantity: string, unitCost: string) {
  fireEvent.change(within(line(n)).getByLabelText('Quantity'), { target: { value: quantity } });
  fireEvent.change(within(line(n)).getByLabelText('Unit cost'), { target: { value: unitCost } });
}

async function fillValidForm() {
  await chooseSupplier();
  fireEvent.change(screen.getByLabelText('Order date'), { target: { value: '2026-12-28' } });
  await chooseProduct(1);
  fill(1, '2', '700');
}

// jsdom never sets validity.badInput, so this sets what Chrome reports for a date like 31 Feb
function setBadInput(input: HTMLElement, badInput: boolean) {
  Object.defineProperty(input, 'validity', { configurable: true, value: { badInput } });
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('PurchaseOrderPage, create mode (IMS-20)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(suppliersApi, 'listSuppliers').mockResolvedValue({
      items: [{ id: 1, name: 'Tech Source BD', phone: '01911000002' }],
      page: 1,
      size: 10,
      total: 1,
    } as never);
    vi.spyOn(productsApi, 'listProducts').mockResolvedValue({
      items: [{ id: 3, name: 'A4Tech OP-720 Wired Mouse', sku: 'MS-OP720' }],
      page: 1,
      pageSize: 10,
      total: 1,
    } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows an empty new order with only the Save button', () => {
    renderPage();

    expect(screen.getByRole('heading', { name: 'New purchase order' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Order' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Line 1' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Order total' })).toHaveTextContent('BDT 0.00');
  });

  it('starts the order date at today in the local time zone, not in UTC', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 29, 0, 30)); // 29 Dec, 00:30 local
    renderPage();

    expect(screen.getByLabelText('Order date')).toHaveValue('2026-12-29');
  });

  it('searches active suppliers only', async () => {
    renderPage();

    fireEvent.click(supplierField());

    await screen.findByRole('option', { name: /Tech Source BD/ });
    expect(suppliersApi.listSuppliers).toHaveBeenCalledWith({
      q: undefined,
      status: 'active',
      page: 1,
      size: 10,
    });
  });

  it('refuses an empty form: sends nothing, shows the errors and moves focus to the first one', async () => {
    const create = vi.spyOn(purchaseOrdersApi, 'createPurchaseOrder');
    renderPage();
    fireEvent.change(screen.getByLabelText('Order date'), { target: { value: '' } });

    save();

    expect(await screen.findByText('Choose a supplier.')).toBeInTheDocument();
    expect(screen.getByText('Choose the order date.')).toBeInTheDocument();
    expect(within(line(1)).getByText('Choose a product.')).toBeInTheDocument();
    expect(
      within(line(1)).getByText('Quantity must be a whole number, 1 or more.'),
    ).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    expect(supplierField()).toHaveFocus();
    // the list must not open on that focus: it would cover the message under the field
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(suppliersApi.listSuppliers).not.toHaveBeenCalled();
  });

  it('refuses an expected date before the order date', async () => {
    const create = vi.spyOn(purchaseOrdersApi, 'createPurchaseOrder');
    renderPage();
    await fillValidForm();
    fireEvent.change(screen.getByLabelText('Expected date'), { target: { value: '2026-12-27' } });

    save();

    expect(
      await screen.findByText('Expected date cannot be before the order date.'),
    ).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses an impossible expected date instead of saving the order without it', async () => {
    const create = vi.spyOn(purchaseOrdersApi, 'createPurchaseOrder');
    renderPage();
    await fillValidForm();
    setBadInput(screen.getByLabelText('Expected date'), true);

    save();

    expect(await screen.findByText('Choose a valid expected date.')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Expected date')).toHaveFocus();
  });

  it('shows the message on leaving an impossible expected date and removes it once fixed', () => {
    renderPage();
    const expected = screen.getByLabelText('Expected date');

    setBadInput(expected, true);
    fireEvent.blur(expected);
    expect(screen.getByText('Choose a valid expected date.')).toBeInTheDocument();

    setBadInput(expected, false); // the user emptied the field: no change event, only this blur
    fireEvent.blur(expected);
    expect(screen.queryByText('Choose a valid expected date.')).not.toBeInTheDocument();
  });

  it('refuses a date with more than 4 year digits, which the server would reject', async () => {
    const create = vi.spyOn(purchaseOrdersApi, 'createPurchaseOrder');
    renderPage();
    await fillValidForm();
    fireEvent.change(screen.getByLabelText('Expected date'), { target: { value: '12345-01-01' } });

    save();

    expect(await screen.findByText('Choose a valid expected date.')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('sends the order once, even if Save is pressed twice, and opens the saved order', async () => {
    let finish: (po: PurchaseOrder) => void = () => {};
    const create = vi
      .spyOn(purchaseOrdersApi, 'createPurchaseOrder')
      .mockReturnValue(new Promise<PurchaseOrder>((resolve) => (finish = resolve)));
    renderPage();
    await fillValidForm();

    const form = screen.getByRole('form', { name: 'Purchase order' });
    fireEvent.submit(form);
    fireEvent.submit(form); // second press while the first request is running

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      supplierId: 1,
      orderDate: '2026-12-28',
      expectedDate: null,
      lines: [{ productId: 3, quantity: 2, unitCost: 700 }],
    });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await act(async () => finish(CREATED));

    expect(
      await screen.findByText(
        'Opened /purchase-orders/7 Purchase order PO-2026-000777 saved as Draft.',
      ),
    ).toBeInTheDocument();
  });

  it('sends the unit cost as a number with its decimals and the expected date when given', async () => {
    const create = vi.spyOn(purchaseOrdersApi, 'createPurchaseOrder').mockResolvedValue(CREATED);
    renderPage();
    await fillValidForm();
    fill(1, '3', ' 0.07 ');
    fireEvent.change(screen.getByLabelText('Expected date'), { target: { value: '2027-01-05' } });

    save();

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith({
      supplierId: 1,
      orderDate: '2026-12-28',
      expectedDate: '2027-01-05',
      lines: [{ productId: 3, quantity: 3, unitCost: 0.07 }],
    });
  });

  it('keeps what the user typed and shows a server line error next to the right field', async () => {
    vi.spyOn(purchaseOrdersApi, 'createPurchaseOrder').mockRejectedValue(
      httpError(400, { message: ['lines.0.quantity must be at least 1'], statusCode: 400 }),
    );
    renderPage();
    await fillValidForm();

    save();

    expect(await within(line(1)).findByText('Quantity must be at least 1.')).toBeInTheDocument();
    expect(within(line(1)).getByLabelText('Quantity')).toHaveValue('2');
    expect(within(line(1)).getByLabelText('Unit cost')).toHaveValue('700');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('shows the network message when the server cannot be reached, and Save works again', async () => {
    vi.spyOn(purchaseOrdersApi, 'createPurchaseOrder').mockRejectedValue(
      new AxiosError('Network Error'),
    );
    renderPage();
    await fillValidForm();

    save();

    expect(
      await screen.findByText('Could not reach the server. Check your connection and try again.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('shows an inactive supplier next to the supplier field and on the page', async () => {
    const message = 'Inactive suppliers cannot be chosen for a purchase order';
    vi.spyOn(purchaseOrdersApi, 'createPurchaseOrder').mockRejectedValue(
      httpError(422, { code: 'SUPPLIER_INACTIVE', message }),
    );
    renderPage();
    await fillValidForm();

    save();

    expect((await screen.findAllByText(message)).length).toBeGreaterThanOrEqual(1);
    expect(supplierField()).toHaveAttribute('aria-invalid', 'true');
  });

  it('clears the server errors as soon as the user changes something', async () => {
    vi.spyOn(purchaseOrdersApi, 'createPurchaseOrder').mockRejectedValue(
      httpError(400, { message: ['lines.0.quantity must be at least 1'], statusCode: 400 }),
    );
    renderPage();
    await fillValidForm();
    save();
    await within(line(1)).findByText('Quantity must be at least 1.');

    fill(1, '5', '700');

    expect(within(line(1)).queryByText('Quantity must be at least 1.')).not.toBeInTheDocument();
  });
});
