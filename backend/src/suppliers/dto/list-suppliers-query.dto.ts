import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { parseDigitQueryNumber } from '../../common/utils/parse-digit-query-number';

export const MAX_PAGE_SIZE = 100;
export const MAX_PAGE = Math.floor(Number.MAX_SAFE_INTEGER / MAX_PAGE_SIZE);

export class ListSuppliersQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @ApiPropertyOptional({ maxLength: 120 })
  q?: string;

  @IsOptional()
  @IsIn(['active', 'inactive', 'all'])
  @ApiPropertyOptional({ enum: ['active', 'inactive', 'all'], default: 'all' })
  status: 'active' | 'inactive' | 'all' = 'all';

  @IsOptional()
  @Transform(({ value }) => parseDigitQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE, { message: `page must not be greater than ${MAX_PAGE}` })
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: MAX_PAGE, default: 1 })
  page = 1;

  @IsOptional()
  @Transform(({ value }) => parseDigitQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: MAX_PAGE_SIZE, default: 20 })
  size = 20;
}
