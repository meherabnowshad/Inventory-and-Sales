import { FormEvent, useEffect, useRef, useState } from 'react';
import { fetchCategories, type CategoryItem } from '../../services/api';
import {
  fetchActiveCategories,
  type CreateProductInput,
  type Product,
} from '../../services/products';
import { parseProductApiIssue } from '../../utils/apiErrors';

const MAX_PRICE = 9999999.99;
const MAX_INT = 2147483647;

type ProductField = 'sku' | 'name' | 'categoryId' | 'purchasePrice' | 'sellingPrice' | 'minStock';

type FormValues = Record<ProductField, string> & { isActive: boolean };
type FieldErrors = Partial<Record<ProductField, string>> & { form?: string };

export interface ProductFormInitialValues {
  sku?: string;
  name?: string;
  categoryId?: number;
  purchasePrice?: string | number;
  sellingPrice?: string | number;
  minStock?: number;
  isActive?: boolean;
}

export type ProductFormInput = CreateProductInput & { isActive?: boolean };

function formatPrice(value: string | number | undefined): string {
  if (value === undefined || value === '') return '';
  const price = Number(value);
  return Number.isFinite(price) ? price.toFixed(2) : String(value);
}

interface ProductFormProps {
  initialValues?: ProductFormInitialValues;
  editMode?: boolean;
  onSave: (input: ProductFormInput) => Promise<Product>;
  onSaved?: (product: Product) => void;
  onCancel?: () => void;
  submitLabel?: string;
}

const initialFormValues = (values?: ProductFormInitialValues): FormValues => ({
  sku: values?.sku ?? '',
  name: values?.name ?? '',
  categoryId: values?.categoryId?.toString() ?? '',
  purchasePrice: formatPrice(values?.purchasePrice),
  sellingPrice: formatPrice(values?.sellingPrice),
  minStock: values?.minStock?.toString() ?? '',
  isActive: values?.isActive ?? true,
});

function priceDecimalPlaces(value: string): number {
  const [mantissa, exponentText] = value.toLowerCase().split('e');
  const decimalPlaces = mantissa.split('.')[1]?.length ?? 0;
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  return Math.max(0, decimalPlaces - exponent);
}

function validate(values: FormValues): FieldErrors {
  const errors: FieldErrors = {};
  const sku = values.sku.trim();
  const name = values.name.trim();

  if (!sku) errors.sku = 'sku should not be empty';
  else if (sku.length > 40) errors.sku = 'sku must be shorter than or equal to 40 characters';

  if (!name) errors.name = 'name should not be empty';
  else if (name.length > 120) errors.name = 'name must be shorter than or equal to 120 characters';

  const categoryId = Number(values.categoryId);
  if (!values.categoryId || !Number.isInteger(categoryId))
    errors.categoryId = 'categoryId must be an integer number';
  else if (categoryId < 1) errors.categoryId = 'categoryId must not be less than 1';
  else if (categoryId > MAX_INT)
    errors.categoryId = `categoryId must not be greater than ${MAX_INT}`;

  const validatePrice = (field: 'purchasePrice' | 'sellingPrice') => {
    const raw = values[field].trim();
    const price = Number(raw);
    if (!raw || !Number.isFinite(price) || priceDecimalPlaces(raw) > 2) {
      errors[field] = `${field} must be a number conforming to the specified constraints`;
    } else if (price < 0) {
      errors[field] = `${field} must not be less than 0`;
    } else if (price > MAX_PRICE) {
      errors[field] = `${field} must not be greater than ${MAX_PRICE}`;
    }
  };
  validatePrice('purchasePrice');
  validatePrice('sellingPrice');

  const rawMinStock = values.minStock.trim();
  const minStock = Number(rawMinStock);
  if (!rawMinStock || !Number.isInteger(minStock))
    errors.minStock = 'minStock must be an integer number';
  else if (minStock < 0) errors.minStock = 'minStock must not be less than 0';
  else if (minStock > MAX_INT) errors.minStock = `minStock must not be greater than ${MAX_INT}`;

  return errors;
}

const FIELD_LABELS: Record<ProductField, string> = {
  sku: 'SKU',
  name: 'Product name',
  categoryId: 'Category',
  purchasePrice: 'Purchase price',
  sellingPrice: 'Selling price',
  minStock: 'Minimum stock',
};

export function ProductForm({
  initialValues,
  editMode = false,
  onSave,
  onSaved,
  onCancel,
  submitLabel = 'Save product',
}: ProductFormProps) {
  const [values, setValues] = useState<FormValues>(() => initialFormValues(initialValues));
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [currentCategory, setCurrentCategory] = useState<CategoryItem | null>(null);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  const [pendingConfirmation, setPendingConfirmation] = useState<ProductFormInput | null>(null);
  const [noChanges, setNoChanges] = useState(false);
  const saving = useRef(false);
  const activeCategories = categories.filter((category) => category.isActive);
  const categoryOptions = [
    ...activeCategories,
    ...(currentCategory && !activeCategories.some(({ id }) => id === currentCategory.id)
      ? [currentCategory]
      : []),
  ];
  const categoriesReady =
    !categoriesLoading &&
    !categoriesError &&
    (activeCategories.length > 0 || (editMode && currentCategory !== null));
  const purchasePrice = Number(values.purchasePrice);
  const sellingPrice = Number(values.sellingPrice);
  const belowCost =
    values.purchasePrice.trim() !== '' &&
    values.sellingPrice.trim() !== '' &&
    Number.isFinite(purchasePrice) &&
    Number.isFinite(sellingPrice) &&
    sellingPrice < purchasePrice;

  useEffect(() => {
    let active = true;
    const loadCategories = async () => {
      const items = await fetchActiveCategories();
      if (!active) return;
      setCategories(items);
      if (editMode && initialValues?.categoryId !== undefined) {
        let selected = items.find(({ id }) => id === initialValues.categoryId) ?? null;
        if (!selected) {
          const allCategories = await fetchCategories('all');
          selected = allCategories.find(({ id }) => id === initialValues.categoryId) ?? null;
        }
        if (active) setCurrentCategory(selected);
      }
    };
    loadCategories()
      .catch(() => {
        if (active) setCategoriesError('Could not load categories. Please try again.');
      })
      .finally(() => {
        if (active) setCategoriesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [editMode, initialValues?.categoryId]);

  const updateField = (field: ProductField | 'isActive', value: string | boolean) => {
    setValues((current) =>
      field === 'isActive'
        ? { ...current, isActive: Boolean(value) }
        : { ...current, [field]: String(value) },
    );
    setErrors((current) =>
      field === 'isActive'
        ? { ...current, form: undefined }
        : { ...current, [field]: undefined, form: undefined },
    );
    setPendingConfirmation(null);
    setNoChanges(false);
  };

  const save = async (input: ProductFormInput) => {
    if (saving.current) return;
    saving.current = true;
    setIsSaving(true);
    setErrors({});
    try {
      const product = await onSave(input);
      onSaved?.(product);
    } catch (error: unknown) {
      const issue = parseProductApiIssue(error);
      if (issue.kind === 'field-errors') {
        const next: FieldErrors = {};
        (Object.keys(FIELD_LABELS) as ProductField[]).forEach((field) => {
          if (issue.fieldErrors[field]) next[field] = issue.fieldErrors[field];
        });
        if (issue.message) next.form = issue.message;
        setErrors(next);
        if (issue.code === 'SKU_LOCKED') {
          setValues((current) => ({ ...current, sku: initialValues?.sku ?? '' }));
        }
      } else if (issue.kind === 'warning') {
        setErrors({ form: issue.warning.message });
      } else {
        setErrors({ form: issue.message });
      }
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  const buildInput = (): ProductFormInput => ({
    sku: values.sku.trim(),
    name: values.name.trim(),
    categoryId: Number(values.categoryId),
    purchasePrice: Number(Number(values.purchasePrice).toFixed(2)),
    sellingPrice: Number(Number(values.sellingPrice).toFixed(2)),
    minStock: Number(values.minStock),
    ...(editMode ? { isActive: values.isActive } : {}),
  });

  const hasChanges = (input: ProductFormInput): boolean =>
    input.sku !== (initialValues?.sku ?? '') ||
    input.name !== (initialValues?.name ?? '') ||
    input.categoryId !== (initialValues?.categoryId ?? 0) ||
    input.purchasePrice !== Number(initialValues?.purchasePrice ?? 0) ||
    input.sellingPrice !== Number(initialValues?.sellingPrice ?? 0) ||
    input.minStock !== (initialValues?.minStock ?? 0) ||
    (editMode && input.isActive !== (initialValues?.isActive ?? true));

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving.current || !categoriesReady) return;
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const input = buildInput();
    if (editMode && !hasChanges(input)) {
      setNoChanges(true);
      return;
    }
    setNoChanges(false);
    const priceChanged =
      input.purchasePrice !== Number(initialValues?.purchasePrice ?? input.purchasePrice) ||
      input.sellingPrice !== Number(initialValues?.sellingPrice ?? input.sellingPrice);
    if (belowCost && (!editMode || priceChanged)) {
      setPendingConfirmation(input);
      return;
    }
    await save(input);
  };

  const handleSaveAnyway = async () => {
    if (pendingConfirmation) {
      const input = pendingConfirmation;
      setPendingConfirmation(null);
      await save(input);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="bg-white rounded-xl border border-zinc-200 shadow-sm p-6 space-y-5"
    >
      {errors.form && (
        <div
          role="alert"
          className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-sm text-rose-800"
        >
          {errors.form}
        </div>
      )}
      {noChanges && (
        <p role="status" className="text-sm text-zinc-600">
          No changes to save
        </p>
      )}

      {categoriesLoading && (
        <p role="status" className="text-sm text-zinc-500">
          Loading active categories...
        </p>
      )}
      {categoriesError && (
        <p role="alert" className="text-sm text-rose-700">
          {categoriesError}
        </p>
      )}
      {!editMode && !categoriesLoading && !categoriesError && activeCategories.length === 0 && (
        <p
          role="alert"
          className="p-3 bg-amber-50 border border-amber-300 rounded-lg text-sm text-amber-900"
        >
          No active categories are available. Create an active category before adding a product.
        </p>
      )}

      <fieldset
        disabled={!categoriesReady || isSaving || pendingConfirmation !== null}
        className="space-y-5 disabled:opacity-70"
      >
        {(Object.keys(FIELD_LABELS) as ProductField[]).map((field) => {
          const id = `product-${field}`;
          const label = FIELD_LABELS[field];
          return (
            <div key={field} className="space-y-1">
              <label htmlFor={id} className="text-sm font-semibold text-zinc-800">
                {label} <span aria-hidden="true">*</span>
                <span className="sr-only"> (required)</span>
              </label>
              {field === 'categoryId' ? (
                <select
                  id={id}
                  required
                  value={values.categoryId}
                  onChange={(event) => updateField(field, event.target.value)}
                  aria-invalid={Boolean(errors[field])}
                  aria-describedby={errors[field] ? `${id}-error` : undefined}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-800"
                >
                  <option value="">Select an active category</option>
                  {categoryOptions.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                      {!category.isActive ? ' (inactive)' : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={id}
                  type="text"
                  inputMode={
                    field === 'purchasePrice' || field === 'sellingPrice' || field === 'minStock'
                      ? 'decimal'
                      : undefined
                  }
                  required
                  value={values[field]}
                  onChange={(event) => updateField(field, event.target.value)}
                  aria-invalid={Boolean(errors[field])}
                  aria-describedby={errors[field] ? `${id}-error` : undefined}
                  className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-800"
                />
              )}
              {errors[field] && (
                <p id={`${id}-error`} role="alert" className="text-xs text-rose-700">
                  {errors[field]}
                </p>
              )}
              {editMode && field === 'sellingPrice' && belowCost && (
                <p role="status" className="text-sm text-amber-800">
                  Selling price is below purchase price.
                </p>
              )}
            </div>
          );
        })}
        {editMode && (
          <label className="flex items-center gap-3 text-sm font-semibold text-zinc-800">
            <input
              type="checkbox"
              checked={values.isActive}
              onChange={(event) => updateField('isActive', event.target.checked)}
              className="h-4 w-4 rounded border-zinc-300"
            />
            Active
          </label>
        )}
      </fieldset>

      {pendingConfirmation && (
        <div
          role="alertdialog"
          aria-label="Confirm below-cost save"
          className="p-3 bg-amber-50 border border-amber-300 rounded-lg space-y-3"
        >
          <p className="text-sm text-amber-900">
            Selling price is below purchase price. Save anyway?
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingConfirmation(null)}
              className="px-4 py-2 rounded-lg border border-zinc-300 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveAnyway}
              disabled={isSaving}
              className="px-4 py-2 rounded-lg bg-zinc-900 text-sm font-semibold text-white hover:bg-black disabled:opacity-60"
            >
              {isSaving ? 'Saving...' : 'Save anyway'}
            </button>
          </div>
        </div>
      )}

      <div className="flex justify-end gap-2 pt-2">
        {onCancel && pendingConfirmation === null && (
          <button
            type="button"
            onClick={onCancel}
            disabled={isSaving}
            className="px-4 py-2 rounded-lg border border-zinc-300 text-sm font-semibold text-zinc-700 hover:bg-zinc-100"
          >
            Cancel
          </button>
        )}
        {pendingConfirmation === null && (
          <button
            type="submit"
            disabled={!categoriesReady || isSaving}
            className="px-4 py-2 rounded-lg bg-zinc-900 text-sm font-semibold text-white hover:bg-black disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSaving ? 'Saving...' : submitLabel}
          </button>
        )}
      </div>
    </form>
  );
}
