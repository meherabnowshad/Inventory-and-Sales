import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../services/api';
import {
  createSupplier,
  getSupplier,
  listSuppliers,
  readDuplicateSupplier,
  updateSupplier,
} from '../services/suppliers';
import type { Supplier } from '../services/suppliers';

const supplier: Supplier = {
  id: 7,
  name: 'Rahman Traders',
  contactPerson: 'Karim',
  phone: '01811000001',
  email: 'rahman@example.com',
  address: 'Mirpur, Dhaka',
  isActive: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const input = {
  name: 'Rahman Traders',
  contactPerson: null,
  phone: '01811000002',
  email: null,
  address: 'Chattogram',
};

function httpError(status: number, data: unknown): AxiosError {
  const error = new AxiosError('request failed');
  error.response = { status, data } as AxiosError['response'];
  return error;
}

describe('suppliers API (IMS-15)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('lists one page with status, page and size, leaving out an empty search', async () => {
    const page = { items: [supplier], page: 1, size: 20, total: 1 };
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: page } as never);

    await expect(listSuppliers({ q: '', status: 'all', page: 1, size: 20 })).resolves.toEqual(page);
    expect(apiClient.get).toHaveBeenCalledWith('/suppliers', {
      params: { status: 'all', page: 1, size: 20 },
    });
  });

  it('sends the search term', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: { items: [], page: 2, size: 20, total: 0 },
    } as never);

    await listSuppliers({ q: '0181', status: 'active', page: 2, size: 20 });
    expect(apiClient.get).toHaveBeenCalledWith('/suppliers', {
      params: { q: '0181', status: 'active', page: 2, size: 20 },
    });
  });

  it('gets one supplier', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: supplier } as never);

    await expect(getSupplier(7)).resolves.toEqual(supplier);
    expect(apiClient.get).toHaveBeenCalledWith('/suppliers/7');
  });

  it('creates without confirmDuplicate unless the user confirmed', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValue({ data: supplier } as never);

    await createSupplier(input);
    expect(apiClient.post).toHaveBeenLastCalledWith('/suppliers', input);

    await createSupplier(input, true);
    expect(apiClient.post).toHaveBeenLastCalledWith('/suppliers', {
      ...input,
      confirmDuplicate: true,
    });
  });

  it('updates with only the given fields, adding confirmDuplicate when confirmed', async () => {
    vi.spyOn(apiClient, 'patch').mockResolvedValue({ data: supplier } as never);

    await updateSupplier(7, { isActive: false });
    expect(apiClient.patch).toHaveBeenLastCalledWith('/suppliers/7', { isActive: false });

    await updateSupplier(7, { name: 'Rahman Traders' }, true);
    expect(apiClient.patch).toHaveBeenLastCalledWith('/suppliers/7', {
      name: 'Rahman Traders',
      confirmDuplicate: true,
    });
  });

  it('reads the existing supplier from a 409 SUPPLIER_NAME_EXISTS', () => {
    const error = httpError(409, {
      code: 'SUPPLIER_NAME_EXISTS',
      message: 'A supplier with this name already exists.',
      existing: { id: 7, name: 'Rahman Traders', isActive: false },
    });

    expect(readDuplicateSupplier(error)).toEqual({
      id: 7,
      name: 'Rahman Traders',
      isActive: false,
    });
  });

  it('still reports a duplicate when the 409 does not name the existing supplier', () => {
    expect(readDuplicateSupplier(httpError(409, { code: 'SUPPLIER_NAME_EXISTS' }))).toEqual({
      id: null,
      name: null,
      isActive: null,
    });
  });

  it.each([
    ['another 409 code', httpError(409, { code: 'OTHER' })],
    ['a 400', httpError(400, { code: 'SUPPLIER_NAME_EXISTS' })],
    ['a network error', new Error('offline')],
  ])('returns null for %s', (_label, error) => {
    expect(readDuplicateSupplier(error)).toBeNull();
  });
});
