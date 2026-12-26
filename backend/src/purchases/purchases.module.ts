import { Module } from '@nestjs/common';
import { PurchaseOrdersController } from './purchase-orders.controller';
import { PurchaseOrdersService } from './purchase-orders.service';

// Imported by app.module.ts
@Module({
  controllers: [PurchaseOrdersController],
  providers: [PurchaseOrdersService],
})
export class PurchasesModule {}
