import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePurchaseOrderDto } from './create-purchase-order.dto';
import { UpdatePurchaseOrderDto } from './update-purchase-order.dto';

// Names of the fields that fail validation (nested lines show as "lines")
async function badFields(type: new () => object, body: object) {
  const errors = await validate(plainToInstance(type, body), {
    whitelist: true,
    forbidUnknownValues: false,
  });
  return errors.map((error) => error.property).sort();
}

describe('Purchase order DTO rules (IMS-19, FR-PO-01)', () => {
  const line = { productId: 7, quantity: 50, unitCost: 700 };
  const valid = { supplierId: 3, orderDate: '2026-12-28', lines: [line] };

  it('accepts a complete body with and without an expected date', async () => {
    expect(await badFields(CreatePurchaseOrderDto, valid)).toEqual([]);
    expect(
      await badFields(CreatePurchaseOrderDto, { ...valid, expectedDate: '2027-01-05' }),
    ).toEqual([]);
    expect(await badFields(CreatePurchaseOrderDto, { ...valid, expectedDate: null })).toEqual([]);
  });

  it('requires supplier, order date and lines', async () => {
    expect(await badFields(CreatePurchaseOrderDto, {})).toEqual([
      'lines',
      'orderDate',
      'supplierId',
    ]);
  });

  it.each([
    '2026-02-30',
    '2026-13-01',
    '28/12/2026',
    '2026-12-28T10:00:00Z',
    '0000-01-01',
    '',
    20261228,
  ])('rejects order date %s', async (orderDate) => {
    expect(await badFields(CreatePurchaseOrderDto, { ...valid, orderDate })).toEqual(['orderDate']);
  });

  it.each([0, -1, 1.5, '3', null, Number.MAX_SAFE_INTEGER + 2])(
    'rejects supplierId %s',
    async (supplierId) => {
      expect(await badFields(CreatePurchaseOrderDto, { ...valid, supplierId })).toEqual([
        'supplierId',
      ]);
    },
  );

  it('needs 1 to 200 lines', async () => {
    expect(await badFields(CreatePurchaseOrderDto, { ...valid, lines: [] })).toEqual(['lines']);
    expect(
      await badFields(CreatePurchaseOrderDto, { ...valid, lines: Array(200).fill(line) }),
    ).toEqual([]);
    expect(
      await badFields(CreatePurchaseOrderDto, { ...valid, lines: Array(201).fill(line) }),
    ).toEqual(['lines']);
  });

  it.each([
    ['quantity 0', { ...line, quantity: 0 }],
    ['quantity 1.5', { ...line, quantity: 1.5 }],
    ['quantity as text', { ...line, quantity: '5' }],
    ['quantity above Int', { ...line, quantity: 2147483648 }],
    ['unitCost 0 (must be above 0)', { ...line, unitCost: 0 }],
    ['unitCost below 0', { ...line, unitCost: -0.01 }],
    ['unitCost with 3 decimals', { ...line, unitCost: 1.005 }],
    ['unitCost above 9999999.99', { ...line, unitCost: 10000000 }],
    ['unitCost as text', { ...line, unitCost: '10' }],
    ['unitCost NaN', { ...line, unitCost: NaN }],
    ['productId 0', { ...line, productId: 0 }],
    ['no productId', { quantity: 1, unitCost: 1 }],
  ])('rejects a line with %s', async (_name, badLine) => {
    expect(await badFields(CreatePurchaseOrderDto, { ...valid, lines: [badLine] })).toEqual([
      'lines',
    ]);
  });

  it('accepts the smallest unit cost (0.01) and the largest unit cost', async () => {
    for (const unitCost of [0.01, 9999999.99]) {
      expect(
        await badFields(CreatePurchaseOrderDto, { ...valid, lines: [{ ...line, unitCost }] }),
      ).toEqual([]);
    }
  });
});

describe('Purchase order update DTO rules (IMS-19, FR-PO-03)', () => {
  it('accepts any single field and an empty body (the service refuses the empty one)', async () => {
    expect(await badFields(UpdatePurchaseOrderDto, {})).toEqual([]);
    expect(await badFields(UpdatePurchaseOrderDto, { supplierId: 2 })).toEqual([]);
    expect(await badFields(UpdatePurchaseOrderDto, { expectedDate: null })).toEqual([]);
    expect(
      await badFields(UpdatePurchaseOrderDto, {
        lines: [{ productId: 1, quantity: 1, unitCost: 1 }],
      }),
    ).toEqual([]);
  });

  it('refuses null for fields that cannot be cleared and an empty lines list', async () => {
    expect(await badFields(UpdatePurchaseOrderDto, { supplierId: null })).toEqual(['supplierId']);
    expect(await badFields(UpdatePurchaseOrderDto, { orderDate: null })).toEqual(['orderDate']);
    expect(await badFields(UpdatePurchaseOrderDto, { lines: null })).toEqual(['lines']);
    expect(await badFields(UpdatePurchaseOrderDto, { lines: [] })).toEqual(['lines']);
  });

  it('checks the same date and line rules as create', async () => {
    expect(await badFields(UpdatePurchaseOrderDto, { orderDate: '2026-02-30' })).toEqual([
      'orderDate',
    ]);
    expect(await badFields(UpdatePurchaseOrderDto, { expectedDate: '2026-13-01' })).toEqual([
      'expectedDate',
    ]);
    expect(
      await badFields(UpdatePurchaseOrderDto, {
        lines: [{ productId: 1, quantity: 0, unitCost: 1 }],
      }),
    ).toEqual(['lines']);
  });
});

// What the client really reads: the global pipe puts "lines.<index>." in front of each line message
describe('Purchase order line messages through the validation pipe (IMS-19 review)', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const messagesFor = async (line: object) => {
    try {
      await pipe.transform(
        { supplierId: 3, orderDate: '2026-12-28', lines: [line] },
        { type: 'body', metatype: CreatePurchaseOrderDto },
      );
    } catch (e) {
      return (e as BadRequestException).getResponse() as { message: string[] };
    }
    throw new Error('expected a 400');
  };

  it.each([
    [{ productId: 7, quantity: 0, unitCost: 1 }, 'lines.0.quantity must be at least 1'],
    [{ productId: 7, quantity: 1.5, unitCost: 1 }, 'lines.0.quantity must be a whole number'],
    [{ productId: 0, quantity: 1, unitCost: 1 }, 'lines.0.productId must be a whole number from 1'],
    [{ productId: 7, quantity: 1, unitCost: -1 }, 'lines.0.unitCost must be greater than 0'],
    [{ productId: 7, quantity: 1, unitCost: 0 }, 'lines.0.unitCost must be greater than 0'],
    [
      { productId: 7, quantity: 1, unitCost: 1.234 },
      'lines.0.unitCost must be a number with at most 2 decimals',
    ],
  ])('names the line and the field once: %j', async (line, expected) => {
    expect((await messagesFor(line)).message).toContain(expected);
  });
});
