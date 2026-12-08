import { apiClient, fetchCategories } from './api';
import type { CategoryItem } from './api';

export interface ProductWarning {
  code: 'SELLING_BELOW_PURCHASE';
  message: string;
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  categoryId: number;
  purchasePrice: string;
  sellingPrice: string;
  minStock: number;
  stockQty: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  warnings: ProductWarning[];
}

export interface CreateProductInput {
  sku: string;
  name: string;
  categoryId: number;
  purchasePrice: number;
  sellingPrice: number;
  minStock: number;
}

export interface UpdateProductInput {
  sku?: string;
  name?: string;
  categoryId?: number;
  purchasePrice?: number;
  sellingPrice?: number;
  minStock?: number;
  isActive?: boolean;
}

export async function listProducts(): Promise<Product[]> {
  const response = await apiClient.get<Product[]>('/products');
  return response.data;
}

export async function getProduct(id: number): Promise<Product> {
  const response = await apiClient.get<Product>(`/products/${id}`);
  return response.data;
}

export async function createProduct(input: CreateProductInput): Promise<Product> {
  const response = await apiClient.post<Product>('/products', input);
  return response.data;
}

export async function updateProduct(id: number, input: UpdateProductInput): Promise<Product> {
  const response = await apiClient.patch<Product>(`/products/${id}`, input);
  return response.data;
}

export async function fetchActiveCategories(): Promise<CategoryItem[]> {
  return fetchCategories('active');
}
