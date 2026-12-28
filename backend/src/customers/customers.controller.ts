import { Body, Controller, Get, Patch, Post, Query, Req } from '@nestjs/common';
import { AuthUserResponse } from '../auth/auth.service';
import { UserRole } from '../auth/constants/roles';
import { Roles } from '../auth/decorators/roles.decorator';
import { RawParam } from '../common/decorators/raw-param.decorator';
import { ParseIdPipe } from '../common/pipes/parse-id.pipe';
import { CustomersService } from './customers.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { ListCustomersQueryDto } from './dto/list-customers-query.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';

// Routes /api/customers. Administrator and Sales Staff only (SRS permission matrix). No delete
@Controller('customers')
@Roles(UserRole.Administrator, UserRole.SalesStaff)
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Post()
  create(@Body() dto: CreateCustomerDto, @Req() req: { user: AuthUserResponse }) {
    return this.customersService.create(dto, BigInt(req.user.id));
  }

  @Get()
  findAll(@Query() query: ListCustomersQueryDto) {
    return this.customersService.findAll(query);
  }

  @Get(':id')
  findOne(@RawParam('id', ParseIdPipe) id: number) {
    return this.customersService.findOne(id);
  }

  @Patch(':id')
  update(@RawParam('id', ParseIdPipe) id: number, @Body() dto: UpdateCustomerDto) {
    return this.customersService.update(id, dto);
  }
}
