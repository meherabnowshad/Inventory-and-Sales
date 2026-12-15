import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

const MAX_INT32_ID = 2147483647;

// Category.id is stored in a 32-bit Int column, unlike bigint route ids.
@Injectable()
export class ParseInt32IdPipe implements PipeTransform<string, number> {
  transform(value: string): number {
    const id = /^\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isInteger(id) || id < 1 || id > MAX_INT32_ID) {
      throw new BadRequestException('id must be a whole number from 1 to 2147483647');
    }
    return id;
  }
}
