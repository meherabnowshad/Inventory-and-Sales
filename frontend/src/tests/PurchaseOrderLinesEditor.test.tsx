import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PurchaseOrderLinesEditor } from '../components/purchase-orders/PurchaseOrderLinesEditor';
import { newLineDraft, validateLines } from '../utils/purchaseOrderLines';
import type { LineDraft } from '../utils/purchaseOrderLines';
import * as productsApi from '../services/products';

// IMS-20: the line editor of the purchase order screen. Same line rules as the IMS-19 API, checked here before saving

const MOUSE = { id: 3, label: 'A4Tech OP-720 Wired Mouse', detail: 'MS-OP720' };
const CABLE = { id: 4, label: 'Anker PowerLine USB-C Cable 1m', detail: 'CB-ANK1M' };

function draft(overrides: Partial<LineDraft> = {}): LineDraft {
  return { ...newLineDraft(), ...overrides };
}

describe('validateLines', () => {
  it.each(['0', '1.5', '1e3', '-1', ''])('refuses quantity %j', (quantity) => {
    const { errors } = validateLines([draft({ product: MOUSE, quantity, unitCost: '10' })]);
    expect(errors[0].quantity).toBe('Quantity must be a whole number, 1 or more.');
  });

  it.each(['0', '0.00', '1.234', '1e3', '-5', ''])('refuses unit cost %j', (unitCost) => {
    const { errors } = validateLines([draft({ product: MOUSE, quantity: '1', unitCost })]);
    expect(errors[0].unitCost).toBe('Unit cost must be above 0, with up to 2 decimals.');
  });

  it.each(['2147483648', '9999999999'])(
    'gives quantity %j above the limit its own message',
    (quantity) => {
      const { errors } = validateLines([draft({ product: MOUSE, quantity, unitCost: '10' })]);
      expect(errors[0].quantity).toBe('Quantity must be 2,147,483,647 or less.');
    },
  );

  it('accepts the largest quantity, 2,147,483,647', () => {
    const { errors } = validateLines([
      draft({ product: MOUSE, quantity: '2147483647', unitCost: '1' }),
    ]);
    expect(errors).toEqual({});
  });

  it('gives a unit cost above 9,999,999.99 its own message', () => {
    const { errors } = validateLines([
      draft({ product: MOUSE, quantity: '1', unitCost: '10000000' }),
    ]);
    expect(errors[0].unitCost).toBe('Unit cost must be 9,999,999.99 or less.');
  });

  it('asks for a product on a line without one', () => {
    const { errors } = validateLines([draft({ quantity: '1', unitCost: '10' })]);
    expect(errors[0].productId).toBe('Choose a product.');
  });

  it('marks the later line when a product is on the order twice', () => {
    const { errors } = validateLines([
      draft({ product: MOUSE, quantity: '1', unitCost: '10' }),
      draft({ product: CABLE, quantity: '1', unitCost: '10' }),
      draft({ product: MOUSE, quantity: '2', unitCost: '12' }),
    ]);
    expect(errors[0]).toBeUndefined();
    expect(errors[1]).toBeUndefined();
    expect(errors[2].productId).toBe('This product is already on the order.');
  });

  it('refuses a total the database cannot hold, instead of showing a wrong number', () => {
    const result = validateLines([
      draft({ product: MOUSE, quantity: '2147483647', unitCost: '9999999.99' }),
    ]);
    expect(result.totalError).toBe(
      'The order total is too large. Lower a quantity or a unit cost.',
    );
  });

  it('adds up the exact total of the valid lines', () => {
    const result = validateLines([
      draft({ product: MOUSE, quantity: '3', unitCost: '10.5' }),
      draft({ product: CABLE, quantity: '2', unitCost: '1.25' }),
      draft({ quantity: 'x', unitCost: '5' }), // not valid yet, left out of the total
    ]);
    expect(result.totalCents).toBe(BigInt(3400));
    expect(result.totalError).toBeUndefined();
  });

  it('passes a correct list with no errors', () => {
    const result = validateLines([draft({ product: MOUSE, quantity: '1', unitCost: '0.01' })]);
    expect(result.errors).toEqual({});
  });
});

function Harness({
  initial,
  ...rest
}: { initial: LineDraft[] } & Partial<React.ComponentProps<typeof PurchaseOrderLinesEditor>>) {
  const [lines, setLines] = useState(initial);
  return <PurchaseOrderLinesEditor lines={lines} onChange={setLines} {...rest} />;
}

const lineRow = (n: number) => screen.getByRole('group', { name: `Line ${n}` });
const orderTotal = () => screen.getByRole('group', { name: 'Order total' });

describe('PurchaseOrderLinesEditor (IMS-20)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the line total and the order total as soon as quantity and cost are typed', () => {
    render(<Harness initial={[draft({ product: MOUSE })]} />);

    fireEvent.change(within(lineRow(1)).getByLabelText('Quantity'), { target: { value: '3' } });
    fireEvent.change(within(lineRow(1)).getByLabelText('Unit cost'), { target: { value: '10.5' } });

    expect(within(lineRow(1)).getByText('BDT 31.50')).toBeInTheDocument();
    expect(orderTotal()).toHaveTextContent('BDT 31.50');
  });

  it('adds a line, updates the order total, and removes a line again', () => {
    render(<Harness initial={[draft({ product: MOUSE, quantity: '3', unitCost: '10.5' })]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    expect(screen.getByRole('group', { name: 'Line 2' })).toBeInTheDocument();

    fireEvent.change(within(lineRow(2)).getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.change(within(lineRow(2)).getByLabelText('Unit cost'), { target: { value: '1.25' } });
    expect(orderTotal()).toHaveTextContent('BDT 34.00');

    fireEvent.click(within(lineRow(2)).getByRole('button', { name: 'Remove line 2' }));
    expect(screen.queryByRole('group', { name: 'Line 2' })).not.toBeInTheDocument();
    expect(orderTotal()).toHaveTextContent('BDT 31.50');
  });

  it('cannot remove the only line, because an order needs at least one', () => {
    render(<Harness initial={[draft({ product: MOUSE, quantity: '1', unitCost: '5' })]} />);

    expect(screen.getByRole('button', { name: 'Remove line 1' })).toBeDisabled();
  });

  it('stops adding lines at 200', () => {
    const many = Array.from({ length: 200 }, () => draft());
    render(<Harness initial={many} />);

    expect(screen.getByRole('button', { name: 'Add line' })).toBeDisabled();
  });

  it('flags junk typed in a field at once, but leaves an empty field alone until Save is tried', () => {
    render(<Harness initial={[draft()]} />);
    expect(
      screen.queryByText('Quantity must be a whole number, 1 or more.'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Choose a product.')).not.toBeInTheDocument();

    fireEvent.change(within(lineRow(1)).getByLabelText('Quantity'), { target: { value: '0' } });
    expect(
      within(lineRow(1)).getByText('Quantity must be a whole number, 1 or more.'),
    ).toBeInTheDocument();
    expect(within(lineRow(1)).getByLabelText('Quantity')).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows every error of an empty line once showAllErrors is on', () => {
    render(<Harness initial={[draft()]} showAllErrors />);

    expect(within(lineRow(1)).getByText('Choose a product.')).toBeInTheDocument();
    expect(
      within(lineRow(1)).getByText('Quantity must be a whole number, 1 or more.'),
    ).toBeInTheDocument();
    expect(
      within(lineRow(1)).getByText('Unit cost must be above 0, with up to 2 decimals.'),
    ).toBeInTheDocument();
  });

  it('shows a duplicate product next to the second line as soon as it is chosen', () => {
    render(
      <Harness
        initial={[
          draft({ product: MOUSE, quantity: '1', unitCost: '5' }),
          draft({ product: MOUSE, quantity: '1', unitCost: '5' }),
        ]}
      />,
    );

    expect(
      within(lineRow(2)).getByText('This product is already on the order.'),
    ).toBeInTheDocument();
    expect(within(lineRow(1)).queryByText('This product is already on the order.')).toBeNull();
  });

  it('shows the order total error instead of a wrong amount', () => {
    render(
      <Harness
        initial={[draft({ product: MOUSE, quantity: '2147483647', unitCost: '9999999.99' })]}
      />,
    );

    expect(
      screen.getByText('The order total is too large. Lower a quantity or a unit cost.'),
    ).toBeInTheDocument();
    expect(orderTotal()).not.toHaveTextContent('BDT');
  });

  it('shows an error from the server next to the line and field it names', () => {
    render(
      <Harness
        initial={[draft({ product: MOUSE, quantity: '1', unitCost: '5' })]}
        serverErrors={{ 0: { quantity: 'Quantity must be at least 1.' } }}
      />,
    );

    expect(within(lineRow(1)).getByText('Quantity must be at least 1.')).toBeInTheDocument();
  });

  it('searches active products only when the product field is used, and fills the line', async () => {
    const list = vi.spyOn(productsApi, 'listProducts').mockResolvedValue({
      items: [{ id: 3, name: MOUSE.label, sku: MOUSE.detail }],
      page: 1,
      pageSize: 10,
      total: 1,
    } as never);
    render(<Harness initial={[draft()]} />);

    fireEvent.click(within(lineRow(1)).getByLabelText('Product'));
    fireEvent.click(await screen.findByRole('option', { name: /A4Tech OP-720/ }));

    expect(list).toHaveBeenCalledWith({ q: undefined, status: 'active', page: 1, pageSize: 10 });
    expect(within(lineRow(1)).getByLabelText('Product')).toHaveValue(MOUSE.label);
  });

  it('read-only: shows the lines but has no Add or Remove button and no editable field', () => {
    render(
      <Harness initial={[draft({ product: MOUSE, quantity: '2', unitCost: '700' })]} readOnly />,
    );

    expect(screen.queryByRole('button', { name: 'Add line' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove line 1' })).not.toBeInTheDocument();
    expect(within(lineRow(1)).getByLabelText('Quantity')).toBeDisabled();
    expect(within(lineRow(1)).getByLabelText('Unit cost')).toBeDisabled();
    expect(within(lineRow(1)).getByLabelText('Product')).toBeDisabled();
    expect(orderTotal()).toHaveTextContent('BDT 1,400.00');
  });

  it('disabled (a request is running): every field and button is off', () => {
    render(
      <Harness
        initial={[
          draft({ product: MOUSE, quantity: '2', unitCost: '700' }),
          draft({ product: CABLE, quantity: '1', unitCost: '300' }),
        ]}
        disabled
      />,
    );

    expect(screen.getByRole('button', { name: 'Add line' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove line 1' })).toBeDisabled();
    expect(within(lineRow(1)).getByLabelText('Quantity')).toBeDisabled();
  });
});
