import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';
import { IsMoneyAmount } from './is-money.decorator';

// One line of a purchase order (FR-PO-01), nested in create-purchase-order.dto.ts and update-purchase-order.dto.ts
export class PurchaseOrderLineDto {
  @IsInt({ message: 'Line productId must be a whole number' })
  @Min(1, { message: 'Line productId must be a whole number from 1' })
  @Max(Number.MAX_SAFE_INTEGER, { message: 'Line productId is too large' })
  @ApiProperty({ minimum: 1 })
  productId: number;

  // Whole number above 0, within the database Int range (same limits as purchase-order-totals.ts)
  @IsInt({ message: 'Line quantity must be a whole number' })
  @Min(1, { message: 'Line quantity must be at least 1' })
  @Max(2147483647, { message: 'Line quantity is too large' })
  @ApiProperty({ minimum: 1, maximum: 2147483647, example: 50 })
  quantity: number;

  // 0 or more, 2 decimals, up to 9999999.99 (SRS FR-PO-01: unit cost 0 or more)
  @IsMoneyAmount({ message: 'Line unitCost must be a number with at most 2 decimals' })
  @Min(0, { message: 'Line unitCost cannot be negative' })
  @Max(9999999.99, { message: 'Line unitCost must be 9999999.99 or less' })
  @ApiProperty({ minimum: 0, maximum: 9999999.99, example: 700 })
  unitCost: number;
}
