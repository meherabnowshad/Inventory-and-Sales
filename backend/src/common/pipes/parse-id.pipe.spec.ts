import { describe, it, expect } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { ParseIdPipe } from './parse-id.pipe';

// Route ids must be 1..Number.MAX_SAFE_INTEGER; anything else is a 400, never a 500 (bug: oversized ids)
describe('ParseIdPipe', () => {
  const pipe = new ParseIdPipe();

  it.each([
    ['1', 1],
    ['275', 275],
    ['2147483648', 2147483648],
    ['9007199254740991', 9007199254740991],
  ])('accepts %s', (value, expected) => {
    expect(pipe.transform(value)).toBe(expected);
  });

  it.each([
    '0',
    '-1',
    '9007199254740992', // first number JavaScript cannot hold exactly
    '9223372036854775807', // PostgreSQL bigint max, the id from the bug report
    '99999999999999999999999',
    'abc',
    '12abc',
    '1.5',
    '1.0',
    '1e0',
    '1e1',
    '1e3',
    ' 5',
    '',
  ])('refuses %j with 400', (value) => {
    expect(() => pipe.transform(value)).toThrow(BadRequestException);
  });
});
