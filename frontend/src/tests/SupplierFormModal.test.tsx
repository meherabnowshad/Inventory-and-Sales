import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SupplierFormModal } from '../components/suppliers/SupplierFormModal';
import * as suppliersApi from '../services/suppliers';
import type { Supplier } from '../services/suppliers';

const existing: Supplier = {
  id: 7,
  name: 'Rahman Traders',
  contactPerson: 'Karim',
  phone: '01811000001',
  email: 'mirpur@rahman.example',
  address: 'Mirpur, Dhaka',
  isActive: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const labels = {
  name: /^Supplier name/,
  contactPerson: /^Contact person/,
  phone: /^Phone/,
  email: /^Email/,
  address: /^Address/,
};

function httpError(status: number, data: unknown): AxiosError {
  const error = new AxiosError('request failed');
  error.response = { status, data } as AxiosError['response'];
  return error;
}

const duplicateError = () =>
  httpError(409, {
    code: 'SUPPLIER_NAME_EXISTS',
    message: 'A supplier with this name already exists.',
    existing: { id: 7, name: 'Rahman Traders', isActive: true },
  });

function fillNewSupplier() {
  fireEvent.change(screen.getByLabelText(labels.name), { target: { value: ' Rahman Traders ' } });
  fireEvent.change(screen.getByLabelText(labels.phone), { target: { value: '01811000002' } });
  fireEvent.change(screen.getByLabelText(labels.address), { target: { value: 'Chattogram' } });
}

const created = { ...existing, id: 8, phone: '01811000002', address: 'Chattogram' };

describe('SupplierFormModal (IMS-15)', () => {
  const onClose = vi.fn();
  const onSaved = vi.fn();

  beforeEach(() => {
    vi.restoreAllMocks();
    onClose.mockReset();
    onSaved.mockReset();
  });

  it('checks required fields and the phone and email format before calling the API', async () => {
    const create = vi.spyOn(suppliersApi, 'createSupplier');
    render(<SupplierFormModal supplier={null} onClose={onClose} onSaved={onSaved} />);

    fireEvent.change(screen.getByLabelText(labels.phone), { target: { value: '1234' } });
    fireEvent.change(screen.getByLabelText(labels.email), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Supplier name is required')).toBeInTheDocument();
    expect(screen.getByText('Phone must be 11 digits and start with 01')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('creates a supplier with trimmed values and empty optional fields as null', async () => {
    vi.spyOn(suppliersApi, 'createSupplier').mockResolvedValue(created);
    render(<SupplierFormModal supplier={null} onClose={onClose} onSaved={onSaved} />);

    fillNewSupplier();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Supplier "Rahman Traders" added.'));
    expect(suppliersApi.createSupplier).toHaveBeenCalledWith(
      {
        name: 'Rahman Traders',
        contactPerson: null,
        phone: '01811000002',
        email: null,
        address: 'Chattogram',
      },
      false,
    );
  });

  it('on a duplicate name shows the existing supplier next to the entry and saves on Yes', async () => {
    vi.spyOn(suppliersApi, 'createSupplier')
      .mockRejectedValueOnce(duplicateError())
      .mockResolvedValueOnce(created);
    vi.spyOn(suppliersApi, 'getSupplier').mockResolvedValue(existing);
    render(<SupplierFormModal supplier={null} onClose={onClose} onSaved={onSaved} />);

    fillNewSupplier();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByRole('dialog', {
        name: 'A supplier with this name already exists. Is this a different supplier?',
      }),
    ).toBeInTheDocument();
    const existingBox = screen.getByRole('region', { name: 'Existing supplier' });
    expect(await within(existingBox).findByText('01811000001')).toBeInTheDocument();
    expect(
      screen.getByText(/edit the existing record instead of creating a new one/),
    ).toBeInTheDocument();
    expect(within(existingBox).getByText('mirpur@rahman.example')).toBeInTheDocument();
    expect(suppliersApi.getSupplier).toHaveBeenCalledWith(7);
    const entryBox = screen.getByRole('region', { name: 'Your entry' });
    expect(within(entryBox).getByText('01811000002')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Yes, different supplier' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Supplier "Rahman Traders" added.'));
    expect(suppliersApi.createSupplier).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: 'Rahman Traders', phone: '01811000002' }),
      true,
    );
  });

  it('goes back to the form with the entry kept when the user answers No', async () => {
    vi.spyOn(suppliersApi, 'createSupplier').mockRejectedValueOnce(duplicateError());
    vi.spyOn(suppliersApi, 'getSupplier').mockResolvedValue(existing);
    render(<SupplierFormModal supplier={null} onClose={onClose} onSaved={onSaved} />);

    fillNewSupplier();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'No, go back' }));

    expect(screen.getByRole('heading', { name: 'Add supplier' })).toBeInTheDocument();
    expect(screen.getByLabelText(labels.name)).toHaveValue(' Rahman Traders ');
    expect(screen.getByLabelText(labels.phone)).toHaveValue('01811000002');
    expect(suppliersApi.createSupplier).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('still asks when the existing supplier details cannot be loaded', async () => {
    vi.spyOn(suppliersApi, 'createSupplier').mockRejectedValueOnce(duplicateError());
    vi.spyOn(suppliersApi, 'getSupplier').mockRejectedValue(new Error('network'));
    render(<SupplierFormModal supplier={null} onClose={onClose} onSaved={onSaved} />);

    fillNewSupplier();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Details are not available.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yes, different supplier' })).toBeEnabled();
    // Without the details there is nothing to edit against, so the third choice is not offered
    expect(
      screen.queryByRole('button', { name: 'Edit existing supplier' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/If it is the same supplier, choose No and go back/),
    ).toBeInTheDocument();
  });

  it('"Edit existing supplier" updates the existing supplier with the new details', async () => {
    const create = vi.spyOn(suppliersApi, 'createSupplier').mockRejectedValueOnce(duplicateError());
    vi.spyOn(suppliersApi, 'getSupplier').mockResolvedValue(existing);
    const update = vi
      .spyOn(suppliersApi, 'updateSupplier')
      .mockResolvedValue({ ...existing, phone: '01811000002', address: 'Chattogram' });
    render(<SupplierFormModal supplier={null} onClose={onClose} onSaved={onSaved} />);

    fillNewSupplier(); // new phone and address; contact person and email left empty
    // Typed in another case: it matches only ignoring case, so it must not rename the supplier
    fireEvent.change(screen.getByLabelText(labels.name), { target: { value: 'rahman traders' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit existing supplier' }));

    expect(screen.getByRole('heading', { name: 'Edit supplier' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'You are editing the existing supplier "Rahman Traders"',
    );
    // The user's new values stay; empty fields take the existing values instead of erasing them
    expect(screen.getByLabelText(labels.name)).toHaveValue('Rahman Traders'); // existing spelling
    expect(screen.getByLabelText(labels.phone)).toHaveValue('01811000002');
    expect(screen.getByLabelText(labels.address)).toHaveValue('Chattogram');
    expect(screen.getByLabelText(labels.contactPerson)).toHaveValue('Karim');
    expect(screen.getByLabelText(labels.email)).toHaveValue('mirpur@rahman.example');
    expect(update).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Supplier "Rahman Traders" updated.'));
    expect(update).toHaveBeenCalledWith(7, { phone: '01811000002', address: 'Chattogram' }, false);
    expect(create).toHaveBeenCalledTimes(1); // no second supplier was created
  });

  it('keeps Yes disabled until the existing supplier details have loaded', async () => {
    vi.spyOn(suppliersApi, 'createSupplier').mockRejectedValueOnce(duplicateError());
    let finishLoading: (value: Supplier) => void = () => {};
    vi.spyOn(suppliersApi, 'getSupplier').mockReturnValue(
      new Promise<Supplier>((resolve) => {
        finishLoading = resolve;
      }),
    );
    render(<SupplierFormModal supplier={null} onClose={onClose} onSaved={onSaved} />);

    fillNewSupplier();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Loading details...')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yes, different supplier' })).toBeDisabled();

    finishLoading(existing);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Yes, different supplier' })).toBeEnabled(),
    );
  });

  it('mentions when the existing supplier is inactive', async () => {
    vi.spyOn(suppliersApi, 'createSupplier').mockRejectedValueOnce(duplicateError());
    vi.spyOn(suppliersApi, 'getSupplier').mockResolvedValue({ ...existing, isActive: false });
    render(<SupplierFormModal supplier={null} onClose={onClose} onSaved={onSaved} />);

    fillNewSupplier();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit existing supplier' }));

    expect(screen.getByRole('status')).toHaveTextContent('This supplier is inactive');
  });

  it('edits by sending only the changed fields', async () => {
    vi.spyOn(suppliersApi, 'updateSupplier').mockResolvedValue({
      ...existing,
      email: null,
      contactPerson: 'Rahim',
    });
    render(<SupplierFormModal supplier={existing} onClose={onClose} onSaved={onSaved} />);

    expect(screen.getByRole('heading', { name: 'Edit supplier' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(labels.contactPerson), { target: { value: 'Rahim' } });
    fireEvent.change(screen.getByLabelText(labels.email), { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Supplier "Rahman Traders" updated.'));
    expect(suppliersApi.updateSupplier).toHaveBeenCalledWith(
      7,
      { contactPerson: 'Rahim', email: null },
      false,
    );
  });

  it('does not call the API when nothing changed', async () => {
    const update = vi.spyOn(suppliersApi, 'updateSupplier');
    render(<SupplierFormModal supplier={existing} onClose={onClose} onSaved={onSaved} />);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No changes to save.');
    expect(update).not.toHaveBeenCalled();
  });

  it('asks about a duplicate on rename too and resends the same changes on Yes', async () => {
    vi.spyOn(suppliersApi, 'updateSupplier')
      .mockRejectedValueOnce(duplicateError())
      .mockResolvedValueOnce({ ...existing, id: 9, name: 'Rahman Traders' });
    vi.spyOn(suppliersApi, 'getSupplier').mockResolvedValue(existing);
    const other = { ...existing, id: 9, name: 'Rahman Trading', phone: '01811000009' };
    render(<SupplierFormModal supplier={other} onClose={onClose} onSaved={onSaved} />);

    fireEvent.change(screen.getByLabelText(labels.name), { target: { value: 'Rahman Traders' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const existingBox = await screen.findByRole('region', { name: 'Existing supplier' });
    await within(existingBox).findByText('Mirpur, Dhaka'); // details loaded
    // On a rename the user is already editing a supplier, so only Yes and No are offered
    expect(
      screen.queryByRole('button', { name: 'Edit existing supplier' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, different supplier' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(suppliersApi.updateSupplier).toHaveBeenLastCalledWith(
      9,
      { name: 'Rahman Traders' },
      true,
    );
  });

  it('shows a backend validation message next to its field', async () => {
    vi.spyOn(suppliersApi, 'createSupplier').mockRejectedValue(
      httpError(400, { message: ['Phone must be 11 digits and start with 01'] }),
    );
    render(<SupplierFormModal supplier={null} onClose={onClose} onSaved={onSaved} />);

    fillNewSupplier();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('Phone must be 11 digits and start with 01'),
    ).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('shows a general error when saving fails for another reason', async () => {
    vi.spyOn(suppliersApi, 'createSupplier').mockRejectedValue(httpError(500, {}));
    render(<SupplierFormModal supplier={null} onClose={onClose} onSaved={onSaved} />);

    fillNewSupplier();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save the supplier. Please try again.',
    );
  });
});
