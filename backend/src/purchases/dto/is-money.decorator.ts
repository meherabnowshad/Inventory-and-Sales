import { registerDecorator, ValidationOptions } from 'class-validator';

// True for 0 or a number with at most 2 decimals (0.01 steps). Needed because class-validator's
// maxDecimalPlaces throws a TypeError, so the API answered 500, for a number like 0.0000001
export const isMoneyAmount = (value: unknown): boolean => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (value !== 0 && Math.abs(value) < 0.01) return false;
  // toFixed(8) writes the number out in full, so anything after the 2nd decimal must be zeros
  return /^-?\d+\.\d{2}0{6}$/.test(value.toFixed(8));
};

// Used by purchase-order-line.dto.ts for unitCost
export function IsMoneyAmount(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyKey) =>
    registerDecorator({
      name: 'isMoneyAmount',
      target: target.constructor,
      propertyName: propertyKey as string,
      options,
      validator: { validate: isMoneyAmount },
    });
}
