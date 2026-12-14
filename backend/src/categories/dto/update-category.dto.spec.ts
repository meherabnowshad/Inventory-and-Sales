import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateCategoryDto } from './update-category.dto';

describe('UpdateCategoryDto validation', () => {
  const validationErrors = (body: Record<string, unknown>) =>
    validate(plainToInstance(UpdateCategoryDto, body));

  it.each([
    ['name', { name: null }],
    ['isActive', { isActive: null }],
  ])('rejects null %s and names the field', async (field, body) => {
    const errors = await validationErrors(body);
    expect(errors.map((error) => error.property)).toContain(field);
  });

  it('accepts a null description so it can be cleared', async () => {
    expect(await validationErrors({ description: null })).toHaveLength(0);
  });

  it('accepts an empty object and valid values', async () => {
    expect(await validationErrors({})).toHaveLength(0);
    expect(
      await validationErrors({
        name: 'Updated category',
        isActive: false,
        description: 'Optional details',
      }),
    ).toHaveLength(0);
  });
});
