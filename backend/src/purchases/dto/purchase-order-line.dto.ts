import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';
import { IsMoneyAmount } from './is-money.decorator';

// One line of a purchase order (FR-PO-01), nested in create-purchase-order.dto.ts and update-purchase-order.dto.ts
// Messages start with the field name: the pipe adds "lines.<index>." in front, so the client reads "lines.0.quantity must be ..."
export class PurchaseOrderLineDto {
  @IsInt({ message: 'productId must be a whole number' })
  @Min(1, { message: 'productId must be a whole number from 1' })
  @Max(Number.MAX_SAFE_INTEGER, { message: 'productId is too large' })
  @ApiProperty({ minimum: 1 })
  productId: number;

  // Whole number above 0, within the database Int range (same limits as purchase-order-totals.ts)
  @IsInt({ message: 'quantity must be a whole number' })
  @Min(1, { message: 'quantity must be at least 1' })
  @Max(2147483647, { message: 'quantity is too large' })
  @ApiProperty({ minimum: 1, maximum: 2147483647, example: 50 })
  quantity: number;

  // Above 0 (smallest 0.01), 2 decimals, up to 9999999.99 (IMS-19 acceptance criteria, confirmed by SM on 28 Dec)
  @IsMoneyAmount({ message: 'unitCost must be a number with at most 2 decimals' })
  @Min(0.01, { message: 'unitCost must be greater than 0' })
  @Max(9999999.99, { message: 'unitCost must be 9999999.99 or less' })
  @ApiProperty({ minimum: 0.01, maximum: 9999999.99, example: 700 })
  unitCost: number;
}
