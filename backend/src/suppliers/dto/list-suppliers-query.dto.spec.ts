import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { ArgumentMetadata, BadRequestException, ValidationPipe } from '@nestjs/common';
import { ListSuppliersQueryDto, MAX_PAGE } from './list-suppliers-query.dto';

describe('ListSuppliersQueryDto', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const queryMeta: ArgumentMetadata = {
    type: 'query',
    metatype: ListSuppliersQueryDto,
  };

  const messagesOf = async (field: 'page' | 'size', value: unknown): Promise<string> => {
    try {
      await pipe.transform({ [field]: value }, queryMeta);
    } catch (error) {
      if (error instanceof BadRequestException) {
        return JSON.stringify(error.getResponse());
      }
      throw error;
    }
    throw new Error('expected a 400 but the value was accepted');
  };

  it.each([1, MAX_PAGE])('accepts page %s', async (page) => {
    await expect(pipe.transform({ page }, queryMeta)).resolves.toMatchObject({ page });
  });

  it('accepts the default page', async () => {
    await expect(pipe.transform({}, queryMeta)).resolves.toMatchObject({ page: 1, size: 20 });
  });

  it('continues accepting digit strings with leading zeroes', async () => {
    await expect(pipe.transform({ page: '01', size: '01' }, queryMeta)).resolves.toMatchObject({
      page: 1,
      size: 1,
    });
  });

  it.each([MAX_PAGE + 1, 1e20, '9007199254740993', 0, -1, 1.5, 'abc'])(
    'rejects page %s with a message naming page',
    async (page) => {
      expect(await messagesOf('page', page)).toContain('page');
    },
  );

  it.each(['page', 'size'] as const)('rejects non-digit numeric strings for %s', async (field) => {
    for (const value of ['1.0', '1e0', '1e1', '1.5', '+1', ' 1', '1 ', '0x1', 'abc', '']) {
      expect(await messagesOf(field, value)).toContain(field);
    }
  });
});
