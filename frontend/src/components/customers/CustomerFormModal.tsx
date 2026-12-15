import { FormEvent, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { readApiError } from '../../services/api';
import { createCustomer, readPhoneOwner, updateCustomer } from '../../services/customers';
import type { Customer, CustomerInput, CustomerUpdateInput } from '../../services/customers';

interface CustomerFormModalProps {
  customer: Customer | null; // null = add a new customer
  onClose: () => void;
  onSaved: (message: string) => void; // CustomersPage shows it and reloads the list
}

type FieldName = 'name' | 'phone' | 'email' | 'address';
type FieldErrors = Partial<Record<FieldName | 'form', string>>;

// Same rules and messages as the IMS-16 DTOs, so the screen and the API never disagree
const PHONE_PATTERN = /^01[0-9]{9}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const inputClass =
  'w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-800';

function toOptional(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function CustomerFormModal({ customer, onClose, onSaved }: CustomerFormModalProps) {
  const isEdit = customer !== null;
  const [values, setValues] = useState<Record<FieldName, string>>({
    name: customer?.name ?? '',
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    address: customer?.address ?? '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [isSaving, setIsSaving] = useState(false);

  const setField = (field: FieldName, value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  const validate = (): FieldErrors => {
    const found: FieldErrors = {};
    const name = values.name.trim();
    if (!name) found.name = 'Customer name is required';
    // Array.from counts characters as the API does, so an emoji is one and not two
    else if (Array.from(name).length > 120)
      found.name = 'Customer name must be 120 characters or fewer';
    if (!PHONE_PATTERN.test(values.phone.trim()))
      found.phone = 'Phone must be 11 digits and start with 01';
    const email = values.email.trim();
    if (email && (email.length > 254 || !EMAIL_PATTERN.test(email)))
      found.email = 'Enter a valid email address';
    if (Array.from(values.address.trim()).length > 255)
      found.address = 'Address must be 255 characters or fewer';
    return found;
  };

  const buildInput = (): CustomerInput => ({
    name: values.name.trim(),
    phone: values.phone.trim(),
    email: toOptional(values.email),
    address: toOptional(values.address),
  });

  // Edit sends only the fields that changed
  const buildChanges = (original: Customer): CustomerUpdateInput => {
    const input = buildInput();
    const changes: CustomerUpdateInput = {};
    if (input.name !== original.name) changes.name = input.name;
    if (input.phone !== original.phone) changes.phone = input.phone;
    if (input.email !== original.email) changes.email = input.email;
    if (input.address !== original.address) changes.address = input.address;
    return changes;
  };

  const save = async () => {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const changes = customer ? buildChanges(customer) : null;
    if (changes && Object.keys(changes).length === 0) {
      setErrors({ form: 'No changes to save.' });
      return;
    }

    setIsSaving(true);
    try {
      if (customer && changes) {
        const saved = await updateCustomer(customer.id, changes);
        onSaved(`Customer "${saved.name}" updated.`);
      } else {
        const saved = await createCustomer(buildInput());
        onSaved(`Customer "${saved.name}" added.`);
      }
    } catch (error: unknown) {
      setErrors(mapServerError(error, isEdit));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-form-title"
    >
      <form
        onSubmit={handleSubmit}
        noValidate
        className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h2 id="customer-form-title" className="text-lg font-bold text-zinc-900">
            {isEdit ? 'Edit customer' : 'Add customer'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-zinc-400 hover:text-zinc-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {errors.form && (
          <p role="alert" className="text-sm text-rose-700">
            {errors.form}
          </p>
        )}

        <Field
          id="customer-name"
          label="Customer name"
          required
          value={values.name}
          error={errors.name}
          onChange={(value) => setField('name', value)}
        />
        <Field
          id="customer-phone"
          label="Phone"
          required
          type="tel"
          placeholder="01XXXXXXXXX"
          value={values.phone}
          error={errors.phone}
          onChange={(value) => setField('phone', value)}
        />
        <Field
          id="customer-email"
          label="Email"
          type="email"
          value={values.email}
          error={errors.email}
          onChange={(value) => setField('email', value)}
        />
        <div className="space-y-1">
          <label htmlFor="customer-address" className="text-sm font-semibold text-zinc-800">
            Address
          </label>
          <textarea
            id="customer-address"
            rows={2}
            value={values.address}
            onChange={(event) => setField('address', event.target.value)}
            aria-invalid={Boolean(errors.address)}
            className={inputClass}
          />
          {errors.address && <p className="text-xs text-rose-700">{errors.address}</p>}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-zinc-300 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="px-4 py-2 rounded-lg bg-zinc-900 text-sm font-semibold text-white hover:bg-black disabled:opacity-60"
          >
            {isSaving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

interface FieldProps {
  id: string;
  label: string;
  value: string;
  error?: string;
  required?: boolean;
  type?: string;
  placeholder?: string;
  onChange: (value: string) => void;
}

function Field({ id, label, value, error, required, type, placeholder, onChange }: FieldProps) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-semibold text-zinc-800">
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      <input
        id={id}
        type={type ?? 'text'}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={Boolean(error)}
        className={inputClass}
      />
      {error && <p className="text-xs text-rose-700">{error}</p>}
    </div>
  );
}

// A duplicate phone names who has it; a 400 goes next to the field its message names
function mapServerError(error: unknown, isEdit: boolean): FieldErrors {
  const owner = readPhoneOwner(error);
  if (owner) {
    return {
      phone: owner.isActive
        ? `This phone number is already used by ${owner.name}.`
        : `This phone number belongs to an inactive customer, ${owner.name}. Reactivate that customer instead.`,
    };
  }
  const info = readApiError(error);
  if (info.status === 400 && info.messages.length > 0) {
    const found: FieldErrors = {};
    for (const message of info.messages) {
      const lower = message.toLowerCase();
      if (lower.includes('phone')) found.phone ??= message;
      else if (lower.includes('email')) found.email ??= message;
      else if (lower.includes('address')) found.address ??= message;
      else if (lower.includes('customer name')) found.name ??= message;
      else found.form ??= message;
    }
    return found;
  }
  if (info.status === 403) return { form: 'You do not have permission to manage customers.' };
  if (info.status === 404 && isEdit) return { form: 'This customer no longer exists.' };
  return { form: 'Could not save the customer. Please try again.' };
}
