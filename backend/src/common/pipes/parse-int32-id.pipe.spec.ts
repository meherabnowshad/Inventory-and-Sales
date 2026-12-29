import { describe, it, expect } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { ParseInt32IdPipe } from './parse-int32-id.pipe';

describe('ParseInt32IdPipe', () => {
  const pipe = new ParseInt32IdPipe();

  it.each([
    ['1', 1],
    ['2147483647', 2147483647],
  ])('accepts %s', (value, expected) => {
    expect(pipe.transform(value)).toBe(expected);
  });

  it.each([
    '0',
    '-1',
    '2147483648',
    '9007199254740991',
    '9223372036854775807',
    '99999999999999999999',
    'abc',
    '1.5',
    '1.0',
    '1e0',
    '1e1',
    '',
    ' 5',
  ])('refuses %j with 400', (value) => {
    let error: unknown = undefined;
    try {
      pipe.transform(value);
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(BadRequestException);
    if (!(error instanceof BadRequestException)) {
      throw new Error('expected a BadRequestException');
    }
    expect(error.message).toBe('id must be a whole number from 1 to 2147483647');
  });
});
