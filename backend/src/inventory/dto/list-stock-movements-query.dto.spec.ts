import 'reflect-metadata';
import { ArgumentMetadata, BadRequestException, ValidationPipe } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  ListStockMovementsQueryDto,
  MAX_PAGE,
  STOCK_MOVEMENT_TYPES,
  isValidCalendarDate,
} from './list-stock-movements-query.dto';

describe('ListStockMovementsQueryDto (GET /api/stock-movements)', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const metadata: ArgumentMetadata = { type: 'query', metatype: ListStockMovementsQueryDto };
  const parse = (query: Record<string, unknown>) =>
    pipe.transform(query, metadata) as Promise<ListStockMovementsQueryDto>;

  const messagesOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      if (error instanceof BadRequestException) {
        return JSON.stringify(error.getResponse());
      }
      throw error;
    }
    throw new Error('expected a 400 but the value was accepted');
  };

  it('applies default pagination', async () => {
    expect(await parse({})).toMatchObject({ page: 1, pageSize: 20 });
  });

  it('accepts all valid filters together', async () => {
    await expect(
      parse({
        productId: '42',
        type: 'RECEIPT',
        userId: '7',
        from: '2026-12-01',
        to: '2026-12-31',
        page: '2',
        pageSize: '50',
      }),
    ).resolves.toMatchObject({
      productId: 42,
      type: 'RECEIPT',
      userId: 7,
      from: '2026-12-01',
      to: '2026-12-31',
      page: 2,
      pageSize: 50,
    });
  });

  it.each(STOCK_MOVEMENT_TYPES)('accepts type=%s', async (type) => {
    await expect(parse({ type })).resolves.toMatchObject({ type });
  });

  it.each(['receipt', 'TRANSFER', '', null, ['SALE', 'RETURN']])(
    'rejects invalid type=%j',
    async (type) => {
      expect(await messagesOf(parse({ type }))).toContain('type');
    },
  );

  it.each(['productId', 'userId', 'page', 'pageSize'] as const)(
    'rejects non-digit numeric strings for %s',
    async (field) => {
      for (const value of ['1.0', '1e0', '1e1', '1.5', '+1', '0', '-1', 'abc', '']) {
        expect(await messagesOf(parse({ [field]: value }))).toContain(field);
      }
    },
  );

  it('enforces page and pageSize bounds', async () => {
    await expect(parse({ page: String(MAX_PAGE), pageSize: '100' })).resolves.toMatchObject({
      page: MAX_PAGE,
      pageSize: 100,
    });
    expect(await messagesOf(parse({ page: String(MAX_PAGE + 1) }))).toContain('page');
    expect(await messagesOf(parse({ pageSize: '101' }))).toContain('pageSize');
  });

  it('validates real calendar dates in YYYY-MM-DD format', async () => {
    expect(isValidCalendarDate('2024-02-29')).toBe(true);
    expect(isValidCalendarDate('2026-02-29')).toBe(false);
    expect(isValidCalendarDate('2026-02-30')).toBe(false);
    expect(isValidCalendarDate('2026-04-31')).toBe(false);
    expect(isValidCalendarDate('2026-13-01')).toBe(false);
    expect(isValidCalendarDate('31-12-2026')).toBe(false);

    for (const field of ['from', 'to'] as const) {
      await expect(parse({ [field]: '2026-12-31' })).resolves.toMatchObject({
        [field]: '2026-12-31',
      });
      for (const bad of ['2026-02-30', '2026-13-01', '2026/12/01', 'not-a-date', '']) {
        expect(await messagesOf(parse({ [field]: bad }))).toContain(field);
      }
    }
  });
});
