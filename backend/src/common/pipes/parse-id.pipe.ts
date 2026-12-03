import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

// Route ids (":id") must be a whole number from 1 to Number.MAX_SAFE_INTEGER (9007199254740991).
// ParseIntPipe accepts bigger numbers but JavaScript then loses precision, and BigInt(id) can go past
// the PostgreSQL bigint range, which ended in a 500. Anything outside the range is a 400 instead.
// 0 and negative numbers are a 400 too: no row can have such an id
@Injectable()
export class ParseIdPipe implements PipeTransform<string, number> {
  transform(value: string): number {
    const id = /^\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new BadRequestException(
        `id must be a whole number from 1 to ${Number.MAX_SAFE_INTEGER}`,
      );
    }
    return id;
  }
}
