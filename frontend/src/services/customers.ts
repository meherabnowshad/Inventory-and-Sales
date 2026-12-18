import axios from 'axios';
import { apiClient } from './api';

// IMS-17: calls to the IMS-16 customer API, used by the Customers page and its dialogs

export interface Customer {
  id: number;
  name: string;
  phone: string | null; // only the walk-in customer has no phone
  email: string | null;
  address: string | null;
  isWalkIn: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CustomerStatusFilter = 'all' | 'active' | 'inactive';

// name = A-Z ignoring capital and small letters (default); newest = latest created first
export type CustomerSort = 'name' | 'newest';

export interface CustomerListParams {
  q?: string;
  status: CustomerStatusFilter;
  sort?: CustomerSort;
  page: number;
  size: number;
}

export interface CustomerListResponse {
  items: Customer[];
  page: number;
  size: number;
  total: number;
}

export interface CustomerInput {
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
}

export type CustomerUpdateInput = Partial<CustomerInput> & { isActive?: boolean };

// The customer that already has a phone number, from a 409 PHONE_TAKEN
export interface PhoneOwner {
  name: string;
  isActive: boolean;
}

export async function listCustomers(params: CustomerListParams): Promise<CustomerListResponse> {
  const query: Record<string, string | number> = {
    status: params.status,
    page: params.page,
    size: params.size,
  };
  if (params.q) query.q = params.q;
  if (params.sort) query.sort = params.sort;
  const response = await apiClient.get<CustomerListResponse>('/customers', { params: query });
  return response.data;
}

export async function createCustomer(input: CustomerInput): Promise<Customer> {
  const response = await apiClient.post<Customer>('/customers', input);
  return response.data;
}

export async function updateCustomer(id: number, input: CustomerUpdateInput): Promise<Customer> {
  const response = await apiClient.patch<Customer>(`/customers/${id}`, input);
  return response.data;
}

// Returns who has the phone, or null for any other error
export function readPhoneOwner(error: unknown): PhoneOwner | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 409) return null;
  const data = error.response.data as { code?: string; existing?: Partial<PhoneOwner> } | undefined;
  if (data?.code !== 'PHONE_TAKEN' || typeof data.existing?.name !== 'string') return null;
  return { name: data.existing.name, isActive: data.existing.isActive !== false };
}
