import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../services/api';
import {
  createProduct,
  fetchActiveCategories,
  getProduct,
  listProducts,
  updateProduct,
} from '../services/products';
import type { Product } from '../services/products';

const product: Product = {
  id: 12,
  sku: 'KEY-12',
  name: 'Keyboard',
  categoryId: 3,
  purchasePrice: '25.00',
  sellingPrice: '35.00',
  minStock: 4,
  stockQty: 0,
  isActive: true,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  warnings: [],
};

describe('products API', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('lists products and returns the response data', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: [product] } as never);

    await expect(listProducts()).resolves.toEqual([product]);
    expect(apiClient.get).toHaveBeenCalledWith('/products');
  });

  it('gets one product by id', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: product } as never);

    await expect(getProduct(product.id)).resolves.toEqual(product);
    expect(apiClient.get).toHaveBeenCalledWith('/products/12');
  });

  it('creates a product with numeric price inputs and returns string prices', async () => {
    const input = {
      sku: product.sku,
      name: product.name,
      categoryId: product.categoryId,
      purchasePrice: 25,
      sellingPrice: 35,
      minStock: product.minStock,
    };
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ data: product } as never);

    await expect(createProduct(input)).resolves.toEqual(product);
    expect(apiClient.post).toHaveBeenCalledWith('/products', input);
  });

  it('updates one product and returns the response data', async () => {
    const input = { sellingPrice: 40, isActive: false };
    vi.spyOn(apiClient, 'patch').mockResolvedValueOnce({
      data: { ...product, sellingPrice: '40.00', isActive: false },
    } as never);

    await expect(updateProduct(product.id, input)).resolves.toMatchObject({
      sellingPrice: '40.00',
      isActive: false,
    });
    expect(apiClient.patch).toHaveBeenCalledWith('/products/12', input);
  });

  it('lists only active categories through the existing categories API helper', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: [] } as never);

    await expect(fetchActiveCategories()).resolves.toEqual([]);
    expect(apiClient.get).toHaveBeenCalledWith('/categories', { params: { status: 'active' } });
  });
});
