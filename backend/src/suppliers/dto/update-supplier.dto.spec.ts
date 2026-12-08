import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { ArgumentMetadata, BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdateSupplierDto } from './update-supplier.dto';

describe('UpdateSupplierDto validation', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const metadata: ArgumentMetadata = { type: 'body', metatype: UpdateSupplierDto };

  const messagesOf = async (body: Record<string, unknown>): Promise<string> => {
    try {
      await pipe.transform(body, metadata);
    } catch (error) {
      if (error instanceof BadRequestException) {
        return JSON.stringify(error.getResponse());
      }
      throw error;
    }
    throw new Error('expected a 400 but the value was accepted');
  };

  it('rejects isActive sent as null and names the field', async () => {
    expect(await messagesOf({ isActive: null })).toContain('isActive');
  });

  it.each([true, false])('accepts isActive = %j', async (isActive) => {
    await expect(pipe.transform({ isActive }, metadata)).resolves.toMatchObject({ isActive });
  });

  it('accepts an omitted isActive', async () => {
    await expect(pipe.transform({}, metadata)).resolves.toBeInstanceOf(UpdateSupplierDto);
  });
});
