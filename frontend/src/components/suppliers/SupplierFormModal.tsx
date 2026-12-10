import { FormEvent, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X } from 'lucide-react';
import { readApiError } from '../../services/api';
import {
  createSupplier,
  getSupplier,
  readDuplicateSupplier,
  updateSupplier,
} from '../../services/suppliers';
import type {
  DuplicateSupplier,
  Supplier,
  SupplierInput,
  SupplierUpdateInput,
} from '../../services/suppliers';

interface SupplierFormModalProps {
  supplier: Supplier | null; // null = add a new supplier
  onClose: () => void;
  onSaved: (message: string) => void;
}

type FieldName = 'name' | 'contactPerson' | 'phone' | 'email' | 'address';
type FieldErrors = Partial<Record<FieldName | 'form', string>>;

// The existing supplier shown next to the user's entry, so they can tell whether it is the same one
interface DuplicateState {
  existing: DuplicateSupplier;
  details: Supplier | null;
  isLoadingDetails: boolean;
}

// FR-SUP-01: same rules as the backend (IMS-14). Phone and email are only checked for format:
// two suppliers may share a phone or email (BA decision), so there is no uniqueness check
const PHONE_PATTERN = /^01[0-9]{9}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const inputClass =
  'w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-800';

function toOptional(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function SupplierFormModal({ supplier, onClose, onSaved }: SupplierFormModalProps) {
  // The supplier being edited. Starts as the prop; "Edit existing supplier" in the duplicate
  // dialog switches it to the existing supplier, so the user's entry updates that one instead
  const [target, setTarget] = useState<Supplier | null>(supplier);
  const [switchedToExisting, setSwitchedToExisting] = useState(false);
  const isEdit = target !== null;
  const [values, setValues] = useState<Record<FieldName, string>>({
    name: supplier?.name ?? '',
    contactPerson: supplier?.contactPerson ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    address: supplier?.address ?? '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  const [duplicate, setDuplicate] = useState<DuplicateState | null>(null);

  const setField = (field: FieldName, value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  const validate = (): FieldErrors => {
    const found: FieldErrors = {};
    const name = values.name.trim();
    if (!name) found.name = 'Supplier name is required';
    else if (name.length > 120) found.name = 'Supplier name must be 120 characters or fewer';
    if (values.contactPerson.trim().length > 120)
      found.contactPerson = 'Contact person must be 120 characters or fewer';
    if (!PHONE_PATTERN.test(values.phone.trim()))
      found.phone = 'Phone must be 11 digits and start with 01';
    const email = values.email.trim();
    if (email && (email.length > 254 || !EMAIL_PATTERN.test(email)))
      found.email = 'Enter a valid email address';
    if (values.address.trim().length > 255)
      found.address = 'Address must be 255 characters or fewer';
    return found;
  };

  const buildInput = (): SupplierInput => ({
    name: values.name.trim(),
    contactPerson: toOptional(values.contactPerson),
    phone: values.phone.trim(),
    email: toOptional(values.email),
    address: toOptional(values.address),
  });

  // Edit sends only the fields that changed
  const buildChanges = (original: Supplier): SupplierUpdateInput => {
    const input = buildInput();
    const changes: SupplierUpdateInput = {};
    if (input.name !== original.name) changes.name = input.name;
    if (input.contactPerson !== original.contactPerson) changes.contactPerson = input.contactPerson;
    if (input.phone !== original.phone) changes.phone = input.phone;
    if (input.email !== original.email) changes.email = input.email;
    if (input.address !== original.address) changes.address = input.address;
    return changes;
  };

  const showDuplicate = (existing: DuplicateSupplier) => {
    setDuplicate({ existing, details: null, isLoadingDetails: existing.id !== null });
    if (existing.id === null) return;
    // The 409 carries only id, name and status. Load the rest so the user can compare phone and
    // email. If this fails the dialog still works, just without the details
    getSupplier(existing.id)
      .then((details) =>
        setDuplicate((current) =>
          current && current.existing.id === existing.id
            ? { ...current, details, isLoadingDetails: false }
            : current,
        ),
      )
      .catch(() =>
        setDuplicate((current) => (current ? { ...current, isLoadingDetails: false } : current)),
      );
  };

  const save = async (confirmDuplicate: boolean) => {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setDuplicate(null);
      return;
    }

    let changes: SupplierUpdateInput | null = null;
    if (target) {
      changes = buildChanges(target);
      if (Object.keys(changes).length === 0) {
        setErrors({ form: 'No changes to save.' });
        return;
      }
    }

    setIsSaving(true);
    try {
      if (target && changes) {
        const saved = await updateSupplier(target.id, changes, confirmDuplicate);
        onSaved(`Supplier "${saved.name}" updated.`);
      } else {
        const saved = await createSupplier(buildInput(), confirmDuplicate);
        onSaved(`Supplier "${saved.name}" added.`);
      }
    } catch (error: unknown) {
      const existing = readDuplicateSupplier(error);
      if (existing && !confirmDuplicate) {
        showDuplicate(existing);
        return;
      }
      setDuplicate(null);
      setErrors(mapServerError(error, isEdit));
    } finally {
      setIsSaving(false);
    }
  };

  // "Edit existing supplier": keep what the user typed, but save it onto the existing
  // supplier (PATCH with only the changed fields) instead of creating a second one. Fields the user
  // left empty take the existing value, so an empty field does not erase what was already saved.
  // The name keeps the existing spelling: it matched only ignoring case and spaces, and the user
  // came here to update details, not to rename (review follow-up on PR #75)
  const editExisting = (existing: Supplier) => {
    setValues((current) => {
      const keep = (field: FieldName, saved: string | null) =>
        current[field].trim() === '' ? (saved ?? '') : current[field];
      return {
        name: existing.name,
        contactPerson: keep('contactPerson', existing.contactPerson),
        phone: keep('phone', existing.phone),
        email: keep('email', existing.email),
        address: keep('address', existing.address),
      };
    });
    setTarget(existing);
    setSwitchedToExisting(true);
    setDuplicate(null);
    setErrors({});
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save(false);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={duplicate ? 'supplier-duplicate-title' : 'supplier-form-title'}
    >
      {duplicate ? (
        <DuplicatePanel
          duplicate={duplicate}
          entered={buildInput()}
          isSaving={isSaving}
          onYes={() => void save(true)}
          onNo={() => setDuplicate(null)}
          // Only when adding: on a rename the user is already editing a supplier
          onEditExisting={isEdit ? undefined : editExisting}
        />
      ) : (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
        >
          <div className="flex items-center justify-between">
            <h2 id="supplier-form-title" className="text-lg font-bold text-zinc-900">
              {isEdit ? 'Edit supplier' : 'Add supplier'}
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

          {switchedToExisting && target && (
            <p
              role="status"
              className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900"
            >
              You are editing the existing supplier &quot;{target.name}&quot;. Your new details are
              filled in below; check them and press Save.
              {!target.isActive &&
                ' This supplier is inactive; reactivate it from the list if needed.'}
            </p>
          )}

          {errors.form && (
            <p role="alert" className="text-sm text-rose-700">
              {errors.form}
            </p>
          )}

          <Field
            id="supplier-name"
            label="Supplier name"
            required
            value={values.name}
            error={errors.name}
            onChange={(value) => setField('name', value)}
          />
          <Field
            id="supplier-contact-person"
            label="Contact person"
            value={values.contactPerson}
            error={errors.contactPerson}
            onChange={(value) => setField('contactPerson', value)}
          />
          <Field
            id="supplier-phone"
            label="Phone"
            required
            type="tel"
            placeholder="01XXXXXXXXX"
            value={values.phone}
            error={errors.phone}
            onChange={(value) => setField('phone', value)}
          />
          <Field
            id="supplier-email"
            label="Email"
            type="email"
            value={values.email}
            error={errors.email}
            onChange={(value) => setField('email', value)}
          />
          <div className="space-y-1">
            <label htmlFor="supplier-address" className="text-sm font-semibold text-zinc-800">
              Address
            </label>
            <textarea
              id="supplier-address"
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
      )}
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

interface DuplicatePanelProps {
  duplicate: DuplicateState;
  entered: SupplierInput;
  isSaving: boolean;
  onYes: () => void;
  onNo: () => void;
  onEditExisting?: (existing: Supplier) => void; // left out when the third choice is not offered
}

// BA decision on IMS-14/IMS-15: a supplier name is not a unique identity ("Rahman Traders" in Mirpur
// and in Chattogram), so a duplicate name is a warning. The user decides, not the system:
// Yes = save with confirmDuplicate=true, No = back to the form
// Third choice "Edit existing supplier" (user request on IMS-15, BA approval pending): when the
// supplier only got new details such as a new phone, update the existing one instead of adding a copy
function DuplicatePanel({
  duplicate,
  entered,
  isSaving,
  onYes,
  onNo,
  onEditExisting,
}: DuplicatePanelProps) {
  const { existing, details, isLoadingDetails } = duplicate;
  // Needs the loaded details: the edit form compares against them to send only what changed
  const canEditExisting = Boolean(onEditExisting && details);
  const existingName = details?.name ?? existing.name ?? entered.name;
  const existingActive = details?.isActive ?? existing.isActive;

  return (
    <div className="w-full max-w-2xl rounded-xl bg-white p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
        <div className="space-y-1">
          <h2 id="supplier-duplicate-title" className="text-lg font-bold text-zinc-900">
            A supplier with this name already exists. Is this a different supplier?
          </h2>
          <p className="text-sm text-zinc-600">
            {canEditExisting
              ? 'Review the existing record below. If it is the same supplier with updated details, edit the existing record instead of creating a new one.'
              : 'Review the existing record below. If it is the same supplier, choose No and go back.'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
        <section
          aria-label="Existing supplier"
          className="rounded-lg border border-zinc-200 p-3 space-y-1"
        >
          <h3 className="text-xs font-semibold uppercase text-zinc-500">Existing supplier</h3>
          <p className="font-semibold text-zinc-900">
            {existingName}
            {existingActive === false && (
              <span className="ml-1 text-xs font-normal text-zinc-500">(inactive)</span>
            )}
          </p>
          {isLoadingDetails ? (
            <p className="text-xs text-zinc-500">Loading details...</p>
          ) : details ? (
            <SupplierDetails
              contactPerson={details.contactPerson}
              phone={details.phone}
              email={details.email}
              address={details.address}
            />
          ) : (
            <p className="text-xs text-zinc-500">Details are not available.</p>
          )}
        </section>
        <section
          aria-label="Your entry"
          className="rounded-lg border border-zinc-200 p-3 space-y-1"
        >
          <h3 className="text-xs font-semibold uppercase text-zinc-500">Your entry</h3>
          <p className="font-semibold text-zinc-900">{entered.name}</p>
          <SupplierDetails
            contactPerson={entered.contactPerson}
            phone={entered.phone}
            email={entered.email}
            address={entered.address}
          />
        </section>
      </div>

      {/* Small screens: one button per row, main choice on top. Wider: one row, right aligned */}
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onNo}
          disabled={isSaving}
          className="px-4 py-2 rounded-lg border border-zinc-300 text-sm font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-60"
        >
          No, go back
        </button>
        {canEditExisting && details && onEditExisting && (
          <button
            type="button"
            onClick={() => onEditExisting(details)}
            disabled={isSaving}
            className="px-4 py-2 rounded-lg border border-zinc-900 text-sm font-semibold text-zinc-900 hover:bg-zinc-100 disabled:opacity-60"
          >
            Edit existing supplier
          </button>
        )}
        {/* Disabled until the existing details are in, so the user compares before confirming */}
        <button
          type="button"
          onClick={onYes}
          disabled={isSaving || isLoadingDetails}
          className="px-4 py-2 rounded-lg bg-zinc-900 text-sm font-semibold text-white hover:bg-black disabled:opacity-60"
        >
          {isSaving ? 'Saving...' : 'Yes, different supplier'}
        </button>
      </div>
    </div>
  );
}

function SupplierDetails(props: {
  contactPerson: string | null;
  phone: string;
  email: string | null;
  address: string | null;
}) {
  const rows: [string, string | null][] = [
    ['Contact', props.contactPerson],
    ['Phone', props.phone],
    ['Email', props.email],
    ['Address', props.address],
  ];
  return (
    <dl className="space-y-0.5 text-xs">
      {rows.map(([label, value]) => (
        <div key={label} className="flex gap-1">
          <dt className="text-zinc-500">{label}:</dt>
          <dd className="text-zinc-800 break-words">{value || '-'}</dd>
        </div>
      ))}
    </dl>
  );
}

// Backend messages (IMS-14) are written for users, so a 400 is shown next to the field it names
function mapServerError(error: unknown, isEdit: boolean): FieldErrors {
  const info = readApiError(error);
  if (info.status === 400 && info.messages.length > 0) {
    const found: FieldErrors = {};
    for (const message of info.messages) {
      const lower = message.toLowerCase();
      if (lower.includes('phone')) found.phone ??= message;
      else if (lower.includes('email')) found.email ??= message;
      else if (lower.includes('supplier name')) found.name ??= message;
      else found.form ??= message;
    }
    return found;
  }
  if (info.status === 403) return { form: 'You do not have permission to manage suppliers.' };
  if (info.status === 404 && isEdit) return { form: 'This supplier no longer exists.' };
  return { form: 'Could not save the supplier. Please try again.' };
}
