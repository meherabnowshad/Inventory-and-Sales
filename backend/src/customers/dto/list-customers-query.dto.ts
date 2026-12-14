import { NotContains } from 'class-validator';
import { ListSuppliersQueryDto } from '../../suppliers/dto/list-suppliers-query.dto';

// Query of GET /api/customers: q, status, page, size. Same rules and limits as suppliers
export class ListCustomersQueryDto extends ListSuppliersQueryDto {
  // A zero byte cannot be stored or searched in PostgreSQL and ended in a 500
  @NotContains('\u0000', { message: 'Search text contains an invalid character' })
  q?: string;
}
