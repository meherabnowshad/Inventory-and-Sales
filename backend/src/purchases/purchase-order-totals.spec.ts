import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { lineTotal, purchaseOrderTotal } from './purchase-order-totals';

describe('purchase order totals', () => {
  const lineCases: Array<[number, string, string]> = [
    [50, '700.00', '35000.00'],
    [3, '950.00', '2850.00'],
    [3, '0.10', '0.30'],
    [7, '19.99', '139.93'],
    [1, '0', '0.00'],
    [1, '9999999.99', '9999999.99'],
  ];

  it.each(lineCases)('calculates %i x %s as %s', (quantity, unitCost, expected) => {
    expect(lineTotal(quantity, unitCost).toFixed(2)).toBe(expected);
  });

  it('matches the generated database total when unit cost has more than two decimal places', () => {
    expect(lineTotal(3, '0.105').toFixed(2)).toBe('0.33');
  });

  it('matches the sum of each line total for three lines', () => {
    const lines = [
      { productId: BigInt(1), quantity: 50, unitCost: new Prisma.Decimal('700.00') },
      { productId: BigInt(2), quantity: 3, unitCost: new Prisma.Decimal('950.00') },
      { productId: BigInt(3), quantity: 3, unitCost: new Prisma.Decimal('0.10') },
    ];
    const expected = lines.reduce(
      (sum, line) => sum.plus(lineTotal(line.quantity, line.unitCost)),
      new Prisma.Decimal(0),
    );

    expect(purchaseOrderTotal(lines).toFixed(2)).toBe(expected.toFixed(2));
    expect(purchaseOrderTotal(lines).toFixed(2)).toBe('37850.30');
  });

  it('rejects duplicate product IDs within one purchase order', () => {
    expect(() =>
      purchaseOrderTotal([
        { productId: BigInt(12), quantity: 1, unitCost: '5.00' },
        { productId: '12', quantity: 2, unitCost: '5.00' },
      ]),
    ).toThrow('Duplicate productId 12');
  });

  it('allows the same product on separate purchase orders', () => {
    const firstPo = purchaseOrderTotal([{ productId: '12', quantity: 1, unitCost: '5.00' }]);
    const secondPo = purchaseOrderTotal([{ productId: BigInt(12), quantity: 2, unitCost: '5.00' }]);

    expect(firstPo.toFixed(2)).toBe('5.00');
    expect(secondPo.toFixed(2)).toBe('10.00');
  });

  it('accepts a purchase order total at the Decimal(12, 2) maximum', () => {
    const total = purchaseOrderTotal([
      { productId: BigInt(1), quantity: 1000, unitCost: '9999999.99' },
      { productId: BigInt(2), quantity: 1, unitCost: '9.99' },
    ]);

    expect(total.toFixed(2)).toBe('9999999999.99');
  });

  it('rejects a purchase order total above the Decimal(12, 2) maximum', () => {
    const lines = [
      { productId: BigInt(1), quantity: 1000, unitCost: '9999999.99' },
      { productId: BigInt(2), quantity: 1, unitCost: '10.00' },
    ];

    expect(() => purchaseOrderTotal(lines)).toThrow(RangeError);
    expect(() => purchaseOrderTotal(lines)).toThrow(
      'purchase order total exceeds the database Decimal(12, 2) range',
    );
  });

  it('accepts the same lines when split across separate purchase orders', () => {
    const firstPo = purchaseOrderTotal([
      { productId: BigInt(1), quantity: 1000, unitCost: '9999999.99' },
    ]);
    const secondPo = purchaseOrderTotal([{ productId: BigInt(2), quantity: 1, unitCost: '10.00' }]);

    expect(firstPo.toFixed(2)).toBe('9999999990.00');
    expect(secondPo.toFixed(2)).toBe('10.00');
  });

  it('returns zero for no lines', () => {
    expect(purchaseOrderTotal([]).toFixed(2)).toBe('0.00');
  });

  it.each([0, -1, 1.5, NaN])('rejects invalid quantity %s', (quantity) => {
    expect(() => lineTotal(quantity, '1.00')).toThrow(
      'quantity must be a positive whole number within the database Int range',
    );
  });

  it.each(['-0.01', '10000000.00', NaN])('rejects invalid unit cost %s', (unitCost) => {
    expect(() => lineTotal(1, unitCost)).toThrow();
  });
});
