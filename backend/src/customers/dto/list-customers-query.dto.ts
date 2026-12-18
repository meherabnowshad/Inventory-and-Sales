import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, NotContains } from 'class-validator';
import { ListSuppliersQueryDto } from '../../suppliers/dto/list-suppliers-query.dto';

// Query of GET /api/customers: q, status, sort, page, size. Same rules and limits as suppliers
export class ListCustomersQueryDto extends ListSuppliersQueryDto {
  // A zero byte cannot be stored or searched in PostgreSQL and ended in a 500
  @NotContains('\u0000', { message: 'Search text contains an invalid character' })
  q?: string;

  // name = A-Z ignoring capital and small letters (default); newest = latest created first (IMS-17 sort bug)
  @IsOptional()
  @IsIn(['name', 'newest'])
  @ApiPropertyOptional({ enum: ['name', 'newest'], default: 'name' })
  sort: 'name' | 'newest' = 'name';
}
