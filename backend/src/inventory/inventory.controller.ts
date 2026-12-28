import { Controller, Get, Query, Req } from '@nestjs/common';
import { AuthUserResponse } from '../auth/auth.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../auth/constants/roles';
import { RawParam } from '../common/decorators/raw-param.decorator';
import { ParseIdPipe } from '../common/pipes/parse-id.pipe';
import { ListStockQueryDto } from './dto/list-stock-query.dto';
import { InventoryService } from './inventory.service';

@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  // SEC10-1 (NFR-SEC-01, BA decision on IMS-12): the answer holds purchase prices and inactive
  // products, which Sales Staff must not see, so only the managing roles may call it (403 for
  // Sales Staff). Screens use GET /api/products, which applies the per-role rules
  @Get()
  @Roles(UserRole.Administrator, UserRole.StoreStaff)
  async getProducts() {
    return this.inventoryService.getProducts();
  }

  @Get('stock')
  listStock(@Query() query: ListStockQueryDto, @Req() req: { user: AuthUserResponse }) {
    return this.inventoryService.listStock(query, req.user.role);
  }

  @Get('stock/:id')
  getStock(@RawParam('id', ParseIdPipe) id: number, @Req() req: { user: AuthUserResponse }) {
    return this.inventoryService.getStock(id, req.user.role);
  }
}
