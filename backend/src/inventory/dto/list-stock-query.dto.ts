import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, Max, Min, ValidateIf } from 'class-validator';
import { MAX_INT } from '../../products/dto/create-product.dto';
import { MAX_PAGE } from '../../products/dto/list-products-query.dto';

export { MAX_PAGE };

const parseQueryNumber = (value: unknown) =>
  typeof value === 'string' ? Number(value) : value === undefined ? undefined : Number.NaN;

export class ListStockQueryDto {
  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => parseQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  categoryId?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) =>
    value === 'true'
      ? true
      : value === 'false'
        ? false
        : value === undefined
          ? undefined
          : 'invalid',
  )
  @IsBoolean()
  lowStock?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['active', 'inactive', 'all'])
  status: 'active' | 'inactive' | 'all' = 'active';

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => parseQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  page = 1;

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => parseQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;
}
