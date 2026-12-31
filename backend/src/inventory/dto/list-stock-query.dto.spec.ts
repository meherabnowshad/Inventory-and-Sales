import 'reflect-metadata';
import { ArgumentMetadata, BadRequestException, ValidationPipe } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ListStockQueryDto, MAX_PAGE } from './list-stock-query.dto';

describe('ListStockQueryDto (GET /api/inventory/stock)', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const metadata: ArgumentMetadata = { type: 'query', metatype: ListStockQueryDto };
  const parse = (query: Record<string, unknown>) =>
    pipe.transform(query, metadata) as Promise<ListStockQueryDto>;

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

  it('applies the defaults', async () => {
    expect(await parse({})).toMatchObject({
      status: 'active',
      page: 1,
      pageSize: 20,
    });
  });

  it('accepts MAX_PAGE and the largest category id', async () => {
    await expect(
      parse({ page: String(MAX_PAGE), categoryId: '2147483647' }),
    ).resolves.toMatchObject({ page: MAX_PAGE, categoryId: 2147483647 });
  });

  it('continues accepting digit strings with leading zeroes', async () => {
    await expect(parse({ categoryId: '01', page: '01', pageSize: '01' })).resolves.toMatchObject({
      categoryId: 1,
      page: 1,
      pageSize: 1,
    });
  });

  it.each(['categoryId', 'page', 'pageSize'] as const)(
    'rejects non-digit numeric strings for %s',
    async (field) => {
      for (const value of ['1.0', '1e0', '1e1', '1.5', '+1', ' 1', '1 ', '0x1', 'abc', '']) {
        expect(await messagesOf(parse({ [field]: value }))).toContain(field);
      }
    },
  );

  it.each([0, -1, 1.5, '0', '-1', '1.5', 'abc', '1e20', String(MAX_PAGE + 1), true])(
    'rejects page=%j and names the field',
    async (page) => {
      expect(await messagesOf(parse({ page }))).toContain('page');
    },
  );

  it.each([0, 101, '0', '101'])('rejects pageSize=%s and names the field', async (pageSize) => {
    expect(await messagesOf(parse({ pageSize }))).toContain('pageSize');
  });

  it.each([
    0,
    -1,
    '0',
    '-1',
    '1.5',
    2147483648,
    '2147483648',
    '9223372036854775807',
    'abc',
    '',
    true,
  ])('rejects categoryId=%j and names the field', async (categoryId) => {
    expect(await messagesOf(parse({ categoryId }))).toContain('categoryId');
  });

  it.each(['true', 'false'])('accepts lowStock=%s', async (lowStock) => {
    await expect(parse({ lowStock })).resolves.toMatchObject({
      lowStock: lowStock === 'true',
    });
  });

  it.each(['maybe', '', null, true, ['true', 'false']])(
    'rejects lowStock=%j and names the field',
    async (lowStock) => {
      expect(await messagesOf(parse({ lowStock }))).toContain('lowStock');
    },
  );

  it.each(['deleted', ''])('rejects status=%j and names the field', async (status) => {
    expect(await messagesOf(parse({ status }))).toContain('status');
  });

  it('trims q and enforces the 120-character limit', async () => {
    await expect(parse({ q: '  k120  ' })).resolves.toMatchObject({ q: 'k120' });
    await expect(parse({ q: 'a'.repeat(120) })).resolves.toMatchObject({ q: 'a'.repeat(120) });
    expect(await messagesOf(parse({ q: 'a'.repeat(121) }))).toContain('q');
  });

  it('rejects null bytes in q', async () => {
    expect(await messagesOf(parse({ q: 'abc\u0000def' }))).toContain(
      'Search text contains an invalid character',
    );
    expect(await messagesOf(parse({ q: '\u0000' }))).toContain(
      'Search text contains an invalid character',
    );
  });

  it.each([
    ['page', null],
    ['page', ''],
    ['page', ['1', '2']],
    ['pageSize', null],
    ['pageSize', ''],
    ['pageSize', ['20', '30']],
    ['categoryId', null],
    ['categoryId', ['1', '2']],
    ['status', null],
    ['status', ['active', 'all']],
  ])('rejects malformed %s=%j and names the field', async (field, value) => {
    expect(await messagesOf(parse({ [field]: value }))).toContain(field);
  });
});
