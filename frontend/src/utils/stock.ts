export type StockStatus = 'In Stock' | 'Low Stock' | 'Out of Stock';

// lowStock comes from GET /api/products (BR-10: stockQty < minStock), so the list and the backend's
// lowStock filter always agree on which products are low
export function getStockStatus(stockQty: number, lowStock: boolean): StockStatus {
  if (stockQty <= 0) return 'Out of Stock';
  if (lowStock) return 'Low Stock';
  return 'In Stock';
}
