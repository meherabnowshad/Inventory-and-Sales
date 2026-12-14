import { Module } from '@nestjs/common';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

// Imported by app.module.ts
@Module({
  controllers: [CustomersController],
  providers: [CustomersService],
})
export class CustomersModule {}
