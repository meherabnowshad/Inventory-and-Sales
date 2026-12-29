import { Body, Controller, Get, HttpCode, Patch, Post, Req } from '@nestjs/common';
import { AuthUserResponse } from '../auth/auth.service';
import { UserRole } from '../auth/constants/roles';
import { Roles } from '../auth/decorators/roles.decorator';
import { RawParam } from '../common/decorators/raw-param.decorator';
import { ParseIdPipe } from '../common/pipes/parse-id.pipe';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto';
import { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto';
import { PurchaseOrdersService } from './purchase-orders.service';

// Routes /api/purchase-orders. Administrator and Store Staff only (engineering spec, API table).
// No delete or list yet (IMS-23); receive is done (IMS-21).
// Ids use RawParam: the global pipe would turn 1.0 or 1e1 into a number before ParseIdPipe sees it (IMS-25.4)
@Controller('purchase-orders')
@Roles(UserRole.Administrator, UserRole.StoreStaff)
export class PurchaseOrdersController {
  constructor(private readonly purchaseOrdersService: PurchaseOrdersService) {}

  @Post()
  create(@Body() dto: CreatePurchaseOrderDto, @Req() req: { user: AuthUserResponse }) {
    return this.purchaseOrdersService.create(dto, BigInt(req.user.id));
  }

  @Get(':id')
  findOne(@RawParam('id', ParseIdPipe) id: number) {
    return this.purchaseOrdersService.findOne(id);
  }

  @Patch(':id')
  update(@RawParam('id', ParseIdPipe) id: number, @Body() dto: UpdatePurchaseOrderDto) {
    return this.purchaseOrdersService.update(id, dto);
  }

  // Draft to Ordered. 200, not 201: nothing new is created
  @Post(':id/order')
  @HttpCode(200)
  order(@RawParam('id', ParseIdPipe) id: number) {
    return this.purchaseOrdersService.order(id);
  }

  // Draft or Ordered to Cancelled
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@RawParam('id', ParseIdPipe) id: number) {
    return this.purchaseOrdersService.cancel(id);
  }

  // Ordered to Received
  @Post(':id/receive')
  @HttpCode(200)
  receive(@RawParam('id', ParseIdPipe) id: number, @Req() req: { user: AuthUserResponse }) {
    return this.purchaseOrdersService.receive(id, BigInt(req.user.id));
  }
}
