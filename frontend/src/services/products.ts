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

// IMS-12 | FR-PRD-06: one row of GET /api/products. Sales Staff gets no purchasePrice and no
// warnings (BA decision on IMS-12), so both keys are optional here
export interface ProductListItem extends Omit<Product, 'purchasePrice' | 'warnings'> {
  purchasePrice?: string;
  warnings?: ProductWarning[];
  categoryName: string;
  lowStock: boolean; // BR-10: stockQty < minStock, decided by the backend
}

// status is honoured for Administrator and Store Staff only; Sales Staff always gets active products
export type ProductStatusFilter = 'active' | 'inactive' | 'all';
export type ProductSortField = 'name' | 'sku' | 'stock';
export type ProductSortOrder = 'asc' | 'desc';

export interface ProductListParams {
  q?: string;
  categoryId?: number;
  status?: ProductStatusFilter;
  lowStock?: boolean;
  sort?: ProductSortField;
  order?: ProductSortOrder;
  page: number;
  pageSize: number;
}

export interface ProductListResponse {
  items: ProductListItem[];
  page: number;
  pageSize: number;
  total: number;
}

// Server-side search, filter and paging. Empty values are left out of the query string
export async function listProducts(params: ProductListParams): Promise<ProductListResponse> {
  const query: Record<string, string | number | boolean> = {
    page: params.page,
    pageSize: params.pageSize,
  };
  if (params.q) query.q = params.q;
  if (params.categoryId !== undefined) query.categoryId = params.categoryId;
  if (params.status) query.status = params.status;
  if (params.lowStock) query.lowStock = true;
  if (params.sort) query.sort = params.sort;
  if (params.order) query.order = params.order;
  const response = await apiClient.get<ProductListResponse>('/products', { params: query });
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
