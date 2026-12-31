import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { parseDigitQueryNumber } from '../../common/utils/parse-digit-query-number';
import { MAX_PAGE } from '../../products/dto/list-products-query.dto';

export { MAX_PAGE };

export const STOCK_MOVEMENT_TYPES = ['RECEIPT', 'SALE', 'RETURN', 'ADJUSTMENT'] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

@ValidatorConstraint({ name: 'isCalendarDate', async: false })
class IsCalendarDateConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return isValidCalendarDate(value);
  }

  defaultMessage(): string {
    return '$property must be a valid calendar date in YYYY-MM-DD format';
  }
}

export class ListStockMovementsQueryDto {
  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => parseDigitQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER })
  productId?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(STOCK_MOVEMENT_TYPES)
  @ApiPropertyOptional({ enum: STOCK_MOVEMENT_TYPES })
  type?: StockMovementType;

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => parseDigitQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER })
  userId?: number;

  // IMS-27 | Inclusive calendar date start in Asia/Dhaka (UTC+6).
  @IsOptional()
  @IsString()
  @Validate(IsCalendarDateConstraint)
  @ApiPropertyOptional({ example: '2026-12-01', description: 'Inclusive start date (Asia/Dhaka)' })
  from?: string;

  // IMS-27 | Inclusive calendar date end in Asia/Dhaka (UTC+6).
  @IsOptional()
  @IsString()
  @Validate(IsCalendarDateConstraint)
  @ApiPropertyOptional({ example: '2026-12-31', description: 'Inclusive end date (Asia/Dhaka)' })
  to?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => parseDigitQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: MAX_PAGE, default: 1 })
  page = 1;

  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => parseDigitQueryNumber(value))
  @IsInt()
  @Min(1)
  @Max(100)
  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 20 })
  pageSize = 20;
}
