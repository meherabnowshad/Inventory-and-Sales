import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsISO8601,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { PurchaseOrderLineDto } from './purchase-order-line.dto';

// Date only, no time. A real calendar day; year 0000 does not exist in PostgreSQL
export const DATE_ONLY = /^(?!0000)\d{4}-\d{2}-\d{2}$/;
export const MAX_LINES = 200;

// Body of POST /api/purchase-orders (FR-PO-01), used by purchase-orders.controller.ts.
// status, total and poNumber are not here: the server sets them and drops them from the body
export class CreatePurchaseOrderDto {
  @IsInt({ message: 'supplierId must be a whole number' })
  @Min(1, { message: 'supplierId must be a whole number from 1' })
  @Max(Number.MAX_SAFE_INTEGER, { message: 'supplierId is too large' })
  @ApiProperty({ minimum: 1 })
  supplierId: number;

  @Matches(DATE_ONLY, { message: 'orderDate must be a date like 2026-12-28' })
  @IsISO8601({ strict: true }, { message: 'orderDate must be a real date like 2026-12-28' })
  @ApiProperty({ example: '2026-12-28' })
  orderDate: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'expectedDate must be a date like 2027-01-05' })
  @IsISO8601({ strict: true }, { message: 'expectedDate must be a real date like 2027-01-05' })
  @ApiPropertyOptional({ type: String, nullable: true, example: '2027-01-05' })
  expectedDate?: string | null;

  @IsArray({ message: 'lines must be a list' })
  @ArrayMinSize(1, { message: 'A purchase order needs at least one line' })
  @ArrayMaxSize(MAX_LINES, { message: `A purchase order can have at most ${MAX_LINES} lines` })
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  @ApiProperty({ type: [PurchaseOrderLineDto], minItems: 1, maxItems: MAX_LINES })
  lines: PurchaseOrderLineDto[];
}
