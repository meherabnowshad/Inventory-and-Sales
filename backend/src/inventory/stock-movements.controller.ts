import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../auth/constants/roles';
import { ListStockMovementsQueryDto } from './dto/list-stock-movements-query.dto';
import { StockMovementsService } from './stock-movements.service';

// IMS-27 | FR-INV-04 (BA decision): Administrator only; Store Staff and Sales Staff receive 403.
@Controller('stock-movements')
@Roles(UserRole.Administrator)
export class StockMovementsController {
  constructor(private readonly stockMovementsService: StockMovementsService) {}

  @Get()
  listMovements(@Query() query: ListStockMovementsQueryDto) {
    return this.stockMovementsService.listMovements(query);
  }
}
