import { Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { StockMovementsController } from './stock-movements.controller';
import { StockMovementsService } from './stock-movements.service';

@Module({
  controllers: [InventoryController, StockMovementsController],
  providers: [InventoryService, StockMovementsService],
})
export class InventoryModule {}
