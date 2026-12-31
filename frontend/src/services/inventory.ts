import { apiClient } from './api';

export type StockStatusFilter = 'active' | 'inactive' | 'all';

// IMS-26 | FR-INV-02: one row of GET /api/inventory/stock.
// stockValue and isActive are returned for Administrator and Store Staff only; Sales Staff never
// receives them so purchasePrice cannot be derived from stockValue / stockQty.
export interface StockListItem {
  id: number;
  sku: string;
  name: string;
  categoryId: number;
  categoryName: string;
  stockQty: number;
  minStock: number;
  lowStock: boolean; // BR-10: strictly stockQty < minStock
  lastMovementAt: string | null; // ISO timestamp of latest stock movement, or null if none
  stockValue?: string; // 2-decimal string (stockQty * purchasePrice), managing roles only
  isActive?: boolean;
}

export interface StockListParams {
  q?: string;
  categoryId?: number;
  lowStock?: boolean;
  status?: StockStatusFilter;
  page: number;
  pageSize: number;
}

export interface StockListResponse {
  items: StockListItem[];
  page: number;
  pageSize: number;
  total: number;
}

export async function listStock(params: StockListParams): Promise<StockListResponse> {
  const query: Record<string, string | number | boolean> = {
    page: params.page,
    pageSize: params.pageSize,
  };
  if (params.q) query.q = params.q;
  if (params.categoryId !== undefined) query.categoryId = params.categoryId;
  if (params.lowStock) query.lowStock = true;
  if (params.status) query.status = params.status;
  const response = await apiClient.get<StockListResponse>('/inventory/stock', { params: query });
  return response.data;
}
