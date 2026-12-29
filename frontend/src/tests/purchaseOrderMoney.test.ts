import { describe, expect, it } from 'vitest';
import {
  MAX_TOTAL_CENTS,
  centsFromServer,
  formatBdt,
  lineTotalCents,
  parseQuantity,
  parseUnitCostCents,
  sumCents,
} from '../utils/purchaseOrderMoney';

// IMS-20: money for the purchase order screen is kept in whole cents so it never drifts like a float

describe('parseQuantity', () => {
  it('accepts whole numbers from 1 up to the database limit', () => {
    expect(parseQuantity('5')).toBe(5);
    expect(parseQuantity(' 12 ')).toBe(12);
    expect(parseQuantity('2147483647')).toBe(2147483647);
  });

  it.each(['0', '-1', '1.5', '1e3', '', ' ', '2147483648', '99999999999999999999', '٣', 'abc'])(
    'refuses %j',
    (raw) => {
      expect(parseQuantity(raw)).toBeNull();
    },
  );
});

describe('parseUnitCostCents', () => {
  it('reads a price with up to 2 decimals as whole cents', () => {
    expect(parseUnitCostCents('700')).toBe(BigInt(70000));
    expect(parseUnitCostCents('10.5')).toBe(BigInt(1050));
    expect(parseUnitCostCents('0.07')).toBe(BigInt(7));
    expect(parseUnitCostCents('0.01')).toBe(BigInt(1));
    expect(parseUnitCostCents('9999999.99')).toBe(BigInt(999999999));
  });

  it.each(['0', '0.00', '1.234', '.5', '-1', '10000000', '9999999.991', '1e3', '', ' ', 'abc'])(
    'refuses %j',
    (raw) => {
      expect(parseUnitCostCents(raw)).toBeNull();
    },
  );
});

describe('lineTotalCents and sumCents', () => {
  it('multiplies exactly, even where a float would lose cents', () => {
    expect(lineTotalCents(3, BigInt(1050))).toBe(BigInt(3150));
    expect(lineTotalCents(2147483647, BigInt(999999999))).toBe(
      BigInt(2147483647) * BigInt(999999999),
    );
  });

  it('adds a list of amounts, and an empty list is 0', () => {
    expect(sumCents([BigInt(3150), BigInt(250)])).toBe(BigInt(3400));
    expect(sumCents([])).toBe(BigInt(0));
  });

  it('knows the largest total the database column can hold (9,999,999,999.99)', () => {
    expect(MAX_TOTAL_CENTS).toBe(BigInt('999999999999'));
  });
});

describe('formatBdt', () => {
  it('shows BDT with 2 decimals and a comma every 3 digits', () => {
    expect(formatBdt(BigInt(123450))).toBe('BDT 1,234.50');
    expect(formatBdt(BigInt(5))).toBe('BDT 0.05');
    expect(formatBdt(BigInt(0))).toBe('BDT 0.00');
    expect(formatBdt(BigInt('999999999999'))).toBe('BDT 9,999,999,999.99');
  });
});

describe('centsFromServer', () => {
  it('reads the amounts the API sends as text with 2 decimals', () => {
    expect(centsFromServer('1234.50')).toBe(BigInt(123450));
    expect(centsFromServer('0.05')).toBe(BigInt(5));
    expect(centsFromServer('700.00')).toBe(BigInt(70000));
  });

  it('throws on text that is not an amount, so a bad answer is never shown as a wrong total', () => {
    expect(() => centsFromServer('abc')).toThrow(RangeError);
    expect(() => centsFromServer('')).toThrow(RangeError);
  });
});
