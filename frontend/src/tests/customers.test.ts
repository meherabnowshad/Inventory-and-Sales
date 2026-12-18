import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../services/api';
import {
  createCustomer,
  listCustomers,
  readPhoneOwner,
  updateCustomer,
} from '../services/customers';

function httpError(status: number, data: unknown): AxiosError {
  const error = new AxiosError('request failed');
  error.response = { status, data } as AxiosError['response'];
  return error;
}

describe('customers service (IMS-17)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('asks for a page of customers and leaves out an empty search', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: [], total: 0 } });

    await listCustomers({ status: 'all', page: 2, size: 20 });

    expect(get).toHaveBeenCalledWith('/customers', {
      params: { status: 'all', page: 2, size: 20 },
    });
  });

  it('sends the search term as q', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: [], total: 0 } });

    await listCustomers({ q: '017', status: 'active', page: 1, size: 20 });

    expect(get).toHaveBeenCalledWith('/customers', {
      params: { q: '017', status: 'active', page: 1, size: 20 },
    });
  });

  it('sends the sort order when one is given', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { items: [], total: 0 } });

    await listCustomers({ status: 'all', sort: 'newest', page: 1, size: 20 });

    expect(get).toHaveBeenCalledWith('/customers', {
      params: { status: 'all', sort: 'newest', page: 1, size: 20 },
    });
  });

  it('creates with POST and updates with PATCH', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
    const patch = vi.spyOn(apiClient, 'patch').mockResolvedValue({ data: {} });
    const input = { name: 'Karim', phone: '01711000001', email: null, address: null };

    await createCustomer(input);
    await updateCustomer(5, { isActive: false });

    expect(post).toHaveBeenCalledWith('/customers', input);
    expect(patch).toHaveBeenCalledWith('/customers/5', { isActive: false });
  });

  it('reads who already has the phone from a 409 PHONE_TAKEN', () => {
    const error = httpError(409, {
      code: 'PHONE_TAKEN',
      existing: { id: 7, name: 'Karim', isActive: false },
    });

    expect(readPhoneOwner(error)).toEqual({ name: 'Karim', isActive: false });
  });

  it('returns null for any other error', () => {
    expect(readPhoneOwner(httpError(409, { code: 'SOMETHING_ELSE' }))).toBeNull();
    expect(readPhoneOwner(httpError(400, { code: 'PHONE_TAKEN' }))).toBeNull();
    expect(readPhoneOwner(new Error('network'))).toBeNull();
  });
});
