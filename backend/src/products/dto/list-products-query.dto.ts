import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { parseDigitQueryNumber } from '../../common/utils/parse-digit-query-number';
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
  @ApiPropertyOptional({ maxLength: 120 })
  q?: string;

  @IsOptional()
  @Transform(({ value }) => parseDigitQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(MAX_INT) // categories.id is a 32-bit INT; a bigger number would fail in the database
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: MAX_INT })
  categoryId?: number;

  // BA decision on IMS-12: active unless the client asks otherwise. inactive and all are honoured for
  // Administrator and Store Staff only; for Sales Staff the service always lists active products
  @IsOptional()
  @IsIn(['active', 'inactive', 'all'])
  @ApiPropertyOptional({ enum: ['active', 'inactive', 'all'], default: 'active' })
  status: 'active' | 'inactive' | 'all' = 'active';

  // BR-10: true = only products whose stock is strictly below their threshold.
  // Only the words "true" and "false" are accepted; "1", "yes" and the like are a 400
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  @ApiPropertyOptional()
  lowStock?: boolean;

  @IsOptional()
  @IsIn(PRODUCT_SORTS)
  @ApiPropertyOptional({ enum: PRODUCT_SORTS, default: 'name' })
  sort: ProductSort = 'name';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  order: 'asc' | 'desc' = 'asc';

  @IsOptional()
  @Transform(({ value }) => parseDigitQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: MAX_PAGE, default: 1 })
  page = 1;

  @IsOptional()
  @Transform(({ value }) => parseDigitQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(100)
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 20 })
  pageSize = 20;
}
