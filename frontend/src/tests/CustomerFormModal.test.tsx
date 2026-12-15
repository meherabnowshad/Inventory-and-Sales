import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerFormModal } from '../components/customers/CustomerFormModal';
import * as customersApi from '../services/customers';
import type { Customer } from '../services/customers';

const existing: Customer = {
  id: 7,
  name: 'Karim Uddin',
  phone: '01711000001',
  email: 'karim@example.com',
  address: 'Mirpur, Dhaka',
  isWalkIn: false,
  isActive: true,
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
};

const labels = { name: /^Customer name/, phone: /^Phone/, email: /^Email/, address: /^Address/ };

function httpError(status: number, data: unknown): AxiosError {
  const error = new AxiosError('request failed');
  error.response = { status, data } as AxiosError['response'];
  return error;
}

function type(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

describe('CustomerFormModal (IMS-17)', () => {
  const onClose = vi.fn();
  const onSaved = vi.fn();

  beforeEach(() => {
    vi.restoreAllMocks();
    onClose.mockReset();
    onSaved.mockReset();
  });

  const open = (customer: Customer | null) =>
    render(<CustomerFormModal customer={customer} onClose={onClose} onSaved={onSaved} />);

  it('checks name, phone and email before calling the API, with the API messages', async () => {
    const create = vi.spyOn(customersApi, 'createCustomer');
    open(null);

    type(labels.phone, '1234');
    type(labels.email, 'not-an-email');
    save();

    expect(await screen.findByText('Customer name is required')).toBeInTheDocument();
    expect(screen.getByText('Phone must be 11 digits and start with 01')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a name over 120 characters and an address over 255', async () => {
    open(null);

    type(labels.name, 'a'.repeat(121));
    type(labels.phone, '01711000002');
    type(labels.address, 'b'.repeat(256));
    save();

    expect(
      await screen.findByText('Customer name must be 120 characters or fewer'),
    ).toBeInTheDocument();
    expect(screen.getByText('Address must be 255 characters or fewer')).toBeInTheDocument();
  });

  it('creates a customer with trimmed values and empty optional fields as null', async () => {
    const create = vi.spyOn(customersApi, 'createCustomer').mockResolvedValue(existing);
    open(null);

    type(labels.name, ' Karim Uddin ');
    type(labels.phone, ' 01711000001 ');
    save();

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Customer "Karim Uddin" added.'));
    expect(create).toHaveBeenCalledWith({
      name: 'Karim Uddin',
      phone: '01711000001',
      email: null,
      address: null,
    });
  });

  it('edit sends only the changed fields, and null to clear one', async () => {
    const update = vi.spyOn(customersApi, 'updateCustomer').mockResolvedValue(existing);
    open(existing);

    type(labels.phone, '01711000009');
    type(labels.email, '');
    save();

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Customer "Karim Uddin" updated.'));
    expect(update).toHaveBeenCalledWith(7, { phone: '01711000009', email: null });
  });

  it('says there is nothing to save when the edit changed nothing', async () => {
    const update = vi.spyOn(customersApi, 'updateCustomer');
    open(existing);

    save();

    expect(await screen.findByRole('alert')).toHaveTextContent('No changes to save.');
    expect(update).not.toHaveBeenCalled();
  });

  it('shows the name of the customer who already has the phone', async () => {
    vi.spyOn(customersApi, 'createCustomer').mockRejectedValue(
      httpError(409, {
        code: 'PHONE_TAKEN',
        existing: { id: 7, name: 'Karim Uddin', isActive: true },
      }),
    );
    open(null);

    type(labels.name, 'Someone Else');
    type(labels.phone, '01711000001');
    save();

    expect(
      await screen.findByText('This phone number is already used by Karim Uddin.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(labels.name)).toHaveValue('Someone Else');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('says to reactivate when the phone belongs to an inactive customer', async () => {
    vi.spyOn(customersApi, 'createCustomer').mockRejectedValue(
      httpError(409, {
        code: 'PHONE_TAKEN',
        existing: { id: 7, name: 'Karim Uddin', isActive: false },
      }),
    );
    open(null);

    type(labels.name, 'Someone Else');
    type(labels.phone, '01711000001');
    save();

    expect(
      await screen.findByText(
        'This phone number belongs to an inactive customer, Karim Uddin. Reactivate that customer instead.',
      ),
    ).toBeInTheDocument();
  });

  it('shows a 400 message from the API under the field it names', async () => {
    vi.spyOn(customersApi, 'createCustomer').mockRejectedValue(
      httpError(400, { message: ['Enter a valid email address'] }),
    );
    open(null);

    type(labels.name, 'Karim');
    type(labels.phone, '01711000001');
    type(labels.email, 'a@b.c');
    save();

    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
  });

  it.each([
    [403, 'You do not have permission to manage customers.'],
    [500, 'Could not save the customer. Please try again.'],
  ])('shows a plain message for a %i', async (status, message) => {
    vi.spyOn(customersApi, 'createCustomer').mockRejectedValue(httpError(status, {}));
    open(null);

    type(labels.name, 'Karim');
    type(labels.phone, '01711000001');
    save();

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });
});
