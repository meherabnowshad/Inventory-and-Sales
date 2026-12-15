import { Prisma } from '@prisma/client';

const MAX_UNIT_COST = new Prisma.Decimal('9999999.99');
const MAX_DECIMAL_12_2 = new Prisma.Decimal('9999999999.99');
const MAX_INT = 2147483647;
const MAX_BIGINT_ID = BigInt('9223372036854775807');

export interface PurchaseOrderLineInput {
  productId: bigint | string;
  quantity: number;
  unitCost: Prisma.Decimal.Value;
}

const normalizeProductId = (productId: bigint | string): string => {
  if (typeof productId === 'string' && !/^\d+$/.test(productId)) {
    throw new RangeError(
      'productId must be a positive whole number within the database BigInt range',
    );
  }

  const id = typeof productId === 'bigint' ? productId : BigInt(productId);
  if (id < BigInt(1) || id > MAX_BIGINT_ID) {
    throw new RangeError(
      'productId must be a positive whole number within the database BigInt range',
    );
  }

  return id.toString();
};

export const lineTotal = (quantity: number, unitCost: Prisma.Decimal.Value): Prisma.Decimal => {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_INT) {
    throw new RangeError('quantity must be a positive whole number within the database Int range');
  }

  let cost: Prisma.Decimal;
  try {
    cost = new Prisma.Decimal(unitCost);
  } catch {
    throw new TypeError('unitCost must be a finite decimal value');
  }

  if (!cost.isFinite()) {
    throw new TypeError('unitCost must be a finite decimal value');
  }
  const storedCost = cost.toDecimalPlaces(2);
  if (storedCost.lessThan(0) || storedCost.greaterThan(MAX_UNIT_COST)) {
    throw new RangeError('unitCost must be between 0 and 9999999.99');
  }

  const total = new Prisma.Decimal(quantity).mul(storedCost);
  if (total.greaterThan(MAX_DECIMAL_12_2)) {
    throw new RangeError('line total exceeds the database Decimal(12, 2) range');
  }

  return total;
};

export const purchaseOrderTotal = (lines: readonly PurchaseOrderLineInput[]): Prisma.Decimal => {
  const productIds = new Set<string>();
  const total = lines.reduce((sum, line) => {
    const productId = normalizeProductId(line.productId);
    if (productIds.has(productId)) {
      throw new Error(`Duplicate productId ${line.productId} in purchase order lines`);
    }
    productIds.add(productId);
    return sum.plus(lineTotal(line.quantity, line.unitCost));
  }, new Prisma.Decimal(0));
  const roundedTotal = total.toDecimalPlaces(2);
  if (roundedTotal.greaterThan(MAX_DECIMAL_12_2)) {
    throw new RangeError('purchase order total exceeds the database Decimal(12, 2) range');
  }
  return roundedTotal;
};
