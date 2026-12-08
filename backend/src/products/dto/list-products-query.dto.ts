import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { MAX_INT } from './create-product.dto';

// Highest page a client may ask for. 100000 pages x 100 rows is far more than one store will hold,
// and it keeps OFFSET a small number: a page like 1e20 would otherwise reach the database and end as a 500
export const MAX_PAGE = 100000;

export const PRODUCT_SORTS = ['name', 'sku', 'stock'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

// Query string of GET /api/products (IMS-12 | FR-PRD-06): search the catalog by name or SKU,
// filter by category, status and low stock, sort by name, SKU or stock, page and pageSize.
// BA decisions on IMS-12: status defaults to active; pageSize 1 to 100, default 20.
// Unknown parameters are dropped by the global ValidationPipe (whitelist)
export class ListProductsQueryDto {
  // Part of a name or SKU, case ignored. 120 = the longest product name
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_INT) // categories.id is a 32-bit INT; a bigger number would fail in the database
  categoryId?: number;

  // BA decision on IMS-12: active unless the client asks otherwise. inactive and all are honoured for
  // Administrator and Store Staff only; for Sales Staff the service always lists active products
  @IsOptional()
  @IsIn(['active', 'inactive', 'all'])
  status: 'active' | 'inactive' | 'all' = 'active';

  // BR-10: true = only products whose stock is strictly below their threshold.
  // Only the words "true" and "false" are accepted; "1", "yes" and the like are a 400
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  lowStock?: boolean;

  @IsOptional()
  @IsIn(PRODUCT_SORTS)
  sort: ProductSort = 'name';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'asc';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}
