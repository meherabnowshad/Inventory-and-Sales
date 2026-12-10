import axios from 'axios';
import { apiClient } from './api';

// IMS-15: screens for the IMS-14 supplier API (FR-SUP-01 to FR-SUP-03).
// Every /api/suppliers route is open to Administrator and Store Staff only

export interface Supplier {
  id: number;
  name: string;
  contactPerson: string | null;
  phone: string;
  email: string | null;
  address: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

// Backend default is 'all'
export type SupplierStatusFilter = 'all' | 'active' | 'inactive';

export interface SupplierListParams {
  q?: string;
  status: SupplierStatusFilter;
  page: number;
  size: number; // the supplier API calls it size (not pageSize as in products)
}

export interface SupplierListResponse {
  items: Supplier[];
  page: number;
  size: number;
  total: number;
}

// Optional fields: null (or an empty string) clears the value
export interface SupplierInput {
  name: string;
  contactPerson: string | null;
  phone: string;
  email: string | null;
  address: string | null;
}

export type SupplierUpdateInput = Partial<SupplierInput> & { isActive?: boolean };

// The supplier that already has the name, from a 409 SUPPLIER_NAME_EXISTS.
// id is null if the response did not say which supplier it is
export interface DuplicateSupplier {
  id: number | null;
  name: string | null;
  isActive: boolean | null;
}

export async function listSuppliers(params: SupplierListParams): Promise<SupplierListResponse> {
  const query: Record<string, string | number> = {
    status: params.status,
    page: params.page,
    size: params.size,
  };
  if (params.q) query.q = params.q;
  const response = await apiClient.get<SupplierListResponse>('/suppliers', { params: query });
  return response.data;
}

export async function getSupplier(id: number): Promise<Supplier> {
  const response = await apiClient.get<Supplier>(`/suppliers/${id}`);
  return response.data;
}

// confirmDuplicate = the user said the name belongs to a different supplier (BA decision on IMS-14)
export async function createSupplier(
  input: SupplierInput,
  confirmDuplicate = false,
): Promise<Supplier> {
  const response = await apiClient.post<Supplier>('/suppliers', {
    ...input,
    ...(confirmDuplicate && { confirmDuplicate: true }),
  });
  return response.data;
}

export async function updateSupplier(
  id: number,
  input: SupplierUpdateInput,
  confirmDuplicate = false,
): Promise<Supplier> {
  const response = await apiClient.patch<Supplier>(`/suppliers/${id}`, {
    ...input,
    ...(confirmDuplicate && { confirmDuplicate: true }),
  });
  return response.data;
}

// A duplicate name is a warning, not a block: the backend answers 409 SUPPLIER_NAME_EXISTS until
// the user confirms. Returns the existing supplier, or null for any other error
export function readDuplicateSupplier(error: unknown): DuplicateSupplier | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 409) return null;
  const data = error.response.data as
    { code?: string; existing?: Partial<DuplicateSupplier> } | undefined;
  if (data?.code !== 'SUPPLIER_NAME_EXISTS') return null;
  const existing = data.existing;
  return {
    id: typeof existing?.id === 'number' ? existing.id : null,
    name: typeof existing?.name === 'string' ? existing.name : null,
    isActive: typeof existing?.isActive === 'boolean' ? existing.isActive : null,
  };
}
