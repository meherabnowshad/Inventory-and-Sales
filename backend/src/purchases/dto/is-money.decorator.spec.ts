import { describe, expect, it } from 'vitest';
import { isMoneyAmount } from './is-money.decorator';

describe('isMoneyAmount (IMS-19 unit cost rule)', () => {
  it.each([0, 0.01, 0.1, 1, 12.5, 19.99, 700, 1234567.89, 9999999.99])('accepts %s', (value) => {
    expect(isMoneyAmount(value)).toBe(true);
  });

  it.each([0.0000001, 1e-9, 0.001, 1.005, 0.123, 5e-324, -0.0000001, NaN, Infinity, -Infinity])(
    'rejects %s without throwing',
    (value) => {
      expect(isMoneyAmount(value)).toBe(false);
    },
  );

  it.each(['10', null, undefined, {}, [], true])('rejects the non-number %s', (value) => {
    expect(isMoneyAmount(value)).toBe(false);
  });
});
