import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PurchaseOrderPage } from '../pages/PurchaseOrderPage';
import * as purchaseOrdersApi from '../services/purchaseOrders';
import * as suppliersApi from '../services/suppliers';
import type { PurchaseOrder, PurchaseOrderStatus } from '../services/purchaseOrders';

// IMS-20: the purchase order screen for an order that already exists (/purchase-orders/:id)

function makeOrder(overrides: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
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
    lines: [
      {
        id: 11,
        productId: 3,
        sku: 'MS-OP720',
        productName: 'A4Tech OP-720 Wired Mouse',
        quantity: 2,
        unitCost: '700.00',
        lineTotal: '1400.00',
      },
    ],
    ...overrides,
  };
}

const withStatus = (
  status: PurchaseOrderStatus,
  allowedNextStatuses: PurchaseOrderStatus[],
): PurchaseOrder => makeOrder({ status, allowedNextStatuses });

function httpError(status: number, data: unknown): AxiosError {
  const error = new AxiosError('request failed');
  error.response = { status, data } as AxiosError['response'];
  return error;
}

function renderOpen(path = '/purchase-orders/7', state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: path, state }]}>
      <Routes>
        <Route path="/purchase-orders/new" element={<PurchaseOrderPage />} />
        <Route path="/purchase-orders/:id" element={<PurchaseOrderPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const line = (n: number) => screen.getByRole('group', { name: `Line ${n}` });
const button = (name: string) => screen.getByRole('button', { name });
const queryButton = (name: string) => screen.queryByRole('button', { name });
const editorTotal = () => screen.getByRole('group', { name: 'Order total' });
const savedTotal = () => screen.getByRole('group', { name: 'Saved total' });

async function openOrder(order: PurchaseOrder = makeOrder()) {
  vi.spyOn(purchaseOrdersApi, 'getPurchaseOrder').mockResolvedValue(order);
  renderOpen();
  await screen.findByRole('heading', { name: `Purchase order ${order.poNumber}` });
}

function edit(n: number, quantity: string, unitCost: string) {
  fireEvent.change(within(line(n)).getByLabelText('Quantity'), { target: { value: quantity } });
  fireEvent.change(within(line(n)).getByLabelText('Unit cost'), { target: { value: unitCost } });
}

// jsdom never sets validity.badInput, so this sets what Chrome reports for a date like 31 Feb
function setBadInput(input: HTMLElement, badInput: boolean) {
  Object.defineProperty(input, 'validity', { configurable: true, value: { badInput } });
}

describe('PurchaseOrderPage, open an order (IMS-20)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // keep any supplier search off the network
    vi.spyOn(suppliersApi, 'listSuppliers').mockResolvedValue({
      items: [],
      page: 1,
      size: 10,
      total: 0,
    } as never);
  });

  it('loads a Draft into the form and offers Save (off until a change), Order and Cancel order', async () => {
    await openOrder();

    expect(purchaseOrdersApi.getPurchaseOrder).toHaveBeenCalledWith(7);
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Supplier' })).toHaveValue('Tech Source BD');
    expect(screen.getByLabelText('Order date')).toHaveValue('2026-12-28');
    expect(within(line(1)).getByRole('combobox', { name: 'Product' })).toHaveValue(
      'A4Tech OP-720 Wired Mouse',
    );
    expect(within(line(1)).getByLabelText('Quantity')).toHaveValue('2');
    expect(within(line(1)).getByLabelText('Unit cost')).toHaveValue('700.00');
    expect(savedTotal()).toHaveTextContent('BDT 1,400.00');
    expect(button('Save')).toBeDisabled();
    expect(button('Order')).toBeEnabled();
    expect(button('Cancel order')).toBeEnabled();
  });

  it('shows a loading message while the order is fetched', async () => {
    let finish: (order: PurchaseOrder) => void = () => {};
    vi.spyOn(purchaseOrdersApi, 'getPurchaseOrder').mockReturnValue(
      new Promise<PurchaseOrder>((resolve) => (finish = resolve)),
    );
    renderOpen();

    expect(screen.getByText('Loading purchase order…')).toBeInTheDocument();

    await act(async () => finish(makeOrder()));
    expect(screen.queryByText('Loading purchase order…')).not.toBeInTheDocument();
  });

  it('Ordered: only Cancel order, nothing can be edited, and no Receive button (that is IMS-21)', async () => {
    await openOrder(withStatus('ORDERED', ['RECEIVED', 'CANCELLED']));

    expect(screen.getByText('Ordered')).toBeInTheDocument();
    expect(button('Cancel order')).toBeEnabled();
    expect(queryButton('Save')).not.toBeInTheDocument();
    expect(queryButton('Order')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /receive/i })).not.toBeInTheDocument();
    expect(queryButton('Add line')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Supplier' })).toBeDisabled();
    expect(screen.getByLabelText('Order date')).toBeDisabled();
    expect(within(line(1)).getByLabelText('Quantity')).toBeDisabled();
  });

  it.each([
    ['RECEIVED', 'Received'],
    ['CANCELLED', 'Cancelled'],
  ] as const)('%s: read-only, no action button at all', async (status, label) => {
    await openOrder(withStatus(status, []));

    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(within(line(1)).getByLabelText('Quantity')).toBeDisabled();
  });

  it('turns Order off while there are unsaved changes, and Save saves them with the server total', async () => {
    await openOrder();

    edit(1, '3', '700');
    expect(button('Order')).toBeDisabled();
    expect(screen.getByText('Save your changes before ordering.')).toBeInTheDocument();
    expect(button('Save')).toBeEnabled();

    const saved = makeOrder({
      total: '2100.00',
      lines: [{ ...makeOrder().lines[0], quantity: 3, lineTotal: '2100.00' }],
    });
    vi.spyOn(purchaseOrdersApi, 'updatePurchaseOrder').mockResolvedValue(saved);
    fireEvent.click(button('Save'));

    expect(await screen.findByText('Changes saved.')).toBeInTheDocument();
    expect(purchaseOrdersApi.updatePurchaseOrder).toHaveBeenCalledWith(7, {
      supplierId: 1,
      orderDate: '2026-12-28',
      expectedDate: null,
      lines: [{ productId: 3, quantity: 3, unitCost: 700 }],
    });
    // the total on the screen and the total of the server are the same
    expect(editorTotal()).toHaveTextContent('BDT 2,100.00');
    expect(savedTotal()).toHaveTextContent('BDT 2,100.00');
    expect(button('Order')).toBeEnabled();
    expect(button('Save')).toBeDisabled();
  });

  it('does not count "700" instead of "700.00" as a change', async () => {
    await openOrder();

    edit(1, '2', '700');

    expect(button('Save')).toBeDisabled();
    expect(button('Order')).toBeEnabled();
  });

  it('refuses a wrong value in an open order before sending anything', async () => {
    const update = vi.spyOn(purchaseOrdersApi, 'updatePurchaseOrder');
    await openOrder();

    edit(1, '0', '700');
    fireEvent.click(button('Save'));

    expect(
      await within(line(1)).findByText('Quantity must be a whole number, 1 or more.'),
    ).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it('does not order a Draft while the expected date is impossible', async () => {
    await openOrder();
    const order = vi.spyOn(purchaseOrdersApi, 'orderPurchaseOrder');
    setBadInput(screen.getByLabelText('Expected date'), true);

    fireEvent.click(button('Order'));

    expect(await screen.findByText('Choose a valid expected date.')).toBeInTheDocument();
    expect(order).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Expected date')).toHaveFocus();
  });

  it('does not erase a saved expected date when the new one is impossible', async () => {
    const update = vi.spyOn(purchaseOrdersApi, 'updatePurchaseOrder');
    await openOrder(makeOrder({ expectedDate: '2027-01-05' }));
    const expected = screen.getByLabelText('Expected date');
    // Chrome empties the value of an impossible date
    fireEvent.change(expected, { target: { value: '' } });
    setBadInput(expected, true);

    fireEvent.click(button('Save'));

    expect(await screen.findByText('Choose a valid expected date.')).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it('Order sends one request even if pressed twice at once, and the order becomes Ordered', async () => {
    await openOrder();
    let finish: (order: PurchaseOrder) => void = () => {};
    const order = vi
      .spyOn(purchaseOrdersApi, 'orderPurchaseOrder')
      .mockReturnValue(new Promise<PurchaseOrder>((resolve) => (finish = resolve)));

    await act(async () => {
      const target = button('Order');
      target.click();
      target.click();
    });

    expect(order).toHaveBeenCalledTimes(1);
    expect(order).toHaveBeenCalledWith(7);
    expect(button('Cancel order')).toBeDisabled(); // every button is off while it runs

    await act(async () => finish(withStatus('ORDERED', ['RECEIVED', 'CANCELLED'])));

    expect(await screen.findByText('Purchase order PO-2026-000777 ordered.')).toBeInTheDocument();
    expect(screen.getByText('Ordered')).toBeInTheDocument();
    expect(queryButton('Order')).not.toBeInTheDocument();
    expect(button('Cancel order')).toBeEnabled();
  });

  it('shows the server reason when Order is refused (a product went inactive) and stays a Draft', async () => {
    await openOrder();
    const message =
      'Product MS-OP720 is inactive. Remove it from the purchase order before ordering';
    vi.spyOn(purchaseOrdersApi, 'orderPurchaseOrder').mockRejectedValue(
      httpError(422, { code: 'PRODUCT_INACTIVE', message }),
    );

    fireEvent.click(button('Order'));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(button('Order')).toBeEnabled();
    expect(button('Save')).toBeDisabled();
  });

  it('shows an inactive supplier at the supplier field when Order is refused', async () => {
    await openOrder();
    const message = 'The supplier is inactive. Choose an active supplier before ordering';
    vi.spyOn(purchaseOrdersApi, 'orderPurchaseOrder').mockRejectedValue(
      httpError(422, { code: 'SUPPLIER_INACTIVE', message }),
    );

    fireEvent.click(button('Order'));

    expect((await screen.findAllByText(message)).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('combobox', { name: 'Supplier' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });

  it('on 409 shows the message and loads the order again so the buttons match the real status', async () => {
    const get = vi
      .spyOn(purchaseOrdersApi, 'getPurchaseOrder')
      .mockResolvedValueOnce(makeOrder())
      .mockResolvedValueOnce(withStatus('CANCELLED', []));
    renderOpen();
    await screen.findByRole('heading', { name: 'Purchase order PO-2026-000777' });
    const message = 'Cannot transition purchase order from CANCELLED to ORDERED';
    vi.spyOn(purchaseOrdersApi, 'orderPurchaseOrder').mockRejectedValue(
      httpError(409, { code: 'INVALID_TRANSITION', message }),
    );

    fireEvent.click(button('Order'));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('Cancel order asks first: Keep order sends nothing', async () => {
    await openOrder();
    const cancel = vi.spyOn(purchaseOrdersApi, 'cancelPurchaseOrder');

    fireEvent.click(button('Cancel order'));
    const dialog = screen.getByRole('dialog', { name: 'Cancel purchase order?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep order' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(cancel).not.toHaveBeenCalled();
    expect(screen.getByText('Draft')).toBeInTheDocument();
  });

  it('confirming the cancel sends one request and the order becomes Cancelled and read-only', async () => {
    await openOrder();
    const cancel = vi
      .spyOn(purchaseOrdersApi, 'cancelPurchaseOrder')
      .mockResolvedValue(withStatus('CANCELLED', []));

    fireEvent.click(button('Cancel order'));
    const dialog = screen.getByRole('dialog', { name: 'Cancel purchase order?' });
    await act(async () => {
      const confirm = within(dialog).getByRole('button', { name: 'Cancel order' });
      confirm.click();
      confirm.click();
    });

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith(7);
    expect(await screen.findByText('Purchase order PO-2026-000777 cancelled.')).toBeInTheDocument();
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: /^(Save|Order|Cancel order)$/ })).toHaveLength(
      0,
    );
  });

  it('an Ordered order can be cancelled too', async () => {
    await openOrder(withStatus('ORDERED', ['RECEIVED', 'CANCELLED']));
    vi.spyOn(purchaseOrdersApi, 'cancelPurchaseOrder').mockResolvedValue(
      withStatus('CANCELLED', []),
    );

    fireEvent.click(button('Cancel order'));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel order' }),
    );

    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
  });

  it('a refused cancel closes the dialog and shows the reason on the page', async () => {
    await openOrder();
    vi.spyOn(purchaseOrdersApi, 'cancelPurchaseOrder').mockRejectedValue(
      httpError(403, { code: 'FORBIDDEN_ROLE', message: 'Forbidden resource' }),
    );

    fireEvent.click(button('Cancel order'));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel order' }),
    );

    expect(await screen.findByText("You don't have permission to do this.")).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
  });

  it('says the order was not found, with a link to start a new one', async () => {
    vi.spyOn(purchaseOrdersApi, 'getPurchaseOrder').mockRejectedValue(
      httpError(404, { message: 'Not Found' }),
    );
    renderOpen();

    expect(await screen.findByText('This purchase order was not found.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New purchase order' })).toHaveAttribute(
      'href',
      '/purchase-orders/new',
    );
  });

  it.each(['abc', '0', '-3', '1e15', '1000000000000000', '7.5'])(
    'an id like %j in the address is "not found" without asking the server',
    (id) => {
      const get = vi.spyOn(purchaseOrdersApi, 'getPurchaseOrder');
      renderOpen(`/purchase-orders/${id}`);

      expect(screen.getByText('This purchase order was not found.')).toBeInTheDocument();
      expect(get).not.toHaveBeenCalled();
    },
  );

  it('shows the message when loading fails, and Try again loads it', async () => {
    const get = vi
      .spyOn(purchaseOrdersApi, 'getPurchaseOrder')
      .mockRejectedValueOnce(new AxiosError('Network Error'))
      .mockResolvedValueOnce(makeOrder());
    renderOpen();

    expect(
      await screen.findByText('Could not reach the server. Check your connection and try again.'),
    ).toBeInTheDocument();

    fireEvent.click(button('Try again'));

    expect(
      await screen.findByRole('heading', { name: 'Purchase order PO-2026-000777' }),
    ).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('still opens a Draft whose supplier is inactive now, and a save keeps that supplier', async () => {
    await openOrder(makeOrder({ supplier: { id: 9, name: 'Old Supplier Ltd' } }));
    expect(screen.getByRole('combobox', { name: 'Supplier' })).toHaveValue('Old Supplier Ltd');
    const update = vi
      .spyOn(purchaseOrdersApi, 'updatePurchaseOrder')
      .mockResolvedValue(makeOrder({ supplier: { id: 9, name: 'Old Supplier Ltd' } }));

    edit(1, '5', '700');
    fireEvent.click(button('Save'));

    await screen.findByText('Changes saved.');
    expect(update).toHaveBeenCalledWith(7, expect.objectContaining({ supplierId: 9 }));
  });

  it('shows the message sent along after a first save', async () => {
    vi.spyOn(purchaseOrdersApi, 'getPurchaseOrder').mockResolvedValue(makeOrder());
    renderOpen('/purchase-orders/7', { notice: 'Purchase order PO-2026-000777 saved as Draft.' });

    expect(
      await screen.findByText('Purchase order PO-2026-000777 saved as Draft.'),
    ).toBeInTheDocument();
  });
});
