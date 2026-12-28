import { ApiPropertyOptional } from '@nestjs/swagger';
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DATE_ONLY, MAX_LINES } from './create-purchase-order.dto';
import { PurchaseOrderLineDto } from './purchase-order-line.dto';

// Body of PATCH /api/purchase-orders/:id (FR-PO-03), Draft only. Send only what changes.
// lines, when sent, replaces all lines of the PO
export class UpdatePurchaseOrderDto {
  // ValidateIf: an absent field is skipped, but null is checked and refused
  @ValidateIf((_, value) => value !== undefined)
  @IsInt({ message: 'supplierId must be a whole number' })
  @Min(1, { message: 'supplierId must be a whole number from 1' })
  @Max(Number.MAX_SAFE_INTEGER, { message: 'supplierId is too large' })
  @ApiPropertyOptional({ minimum: 1 })
  supplierId?: number;

  @ValidateIf((_, value) => value !== undefined)
  @Matches(DATE_ONLY, { message: 'orderDate must be a date like 2026-12-28' })
  @IsISO8601({ strict: true }, { message: 'orderDate must be a real date like 2026-12-28' })
  @ApiPropertyOptional({ example: '2026-12-28' })
  orderDate?: string;

  // null clears the expected date
  @IsOptional()
  @Matches(DATE_ONLY, { message: 'expectedDate must be a date like 2027-01-05' })
  @IsISO8601({ strict: true }, { message: 'expectedDate must be a real date like 2027-01-05' })
  @ApiPropertyOptional({ type: String, nullable: true, example: '2027-01-05' })
  expectedDate?: string | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsArray({ message: 'lines must be a list' })
  @ArrayMinSize(1, { message: 'A purchase order needs at least one line' })
  @ArrayMaxSize(MAX_LINES, { message: `A purchase order can have at most ${MAX_LINES} lines` })
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  @ApiPropertyOptional({ type: [PurchaseOrderLineDto], minItems: 1, maxItems: MAX_LINES })
  lines?: PurchaseOrderLineDto[];
}
