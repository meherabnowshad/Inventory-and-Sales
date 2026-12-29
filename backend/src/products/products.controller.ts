import { Body, Controller, Get, Patch, Post, Query, Req } from '@nestjs/common';
import { RawParam } from '../common/decorators/raw-param.decorator';
import { ParseIdPipe } from '../common/pipes/parse-id.pipe';
import { AuthUserResponse } from '../auth/auth.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../auth/constants/roles';
import { CreateProductDto } from './dto/create-product.dto';
import { ListProductsQueryDto } from './dto/list-products-query.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductsService } from './products.service';

// Routes under /api/products (IMS-10, FR-PRD-01 to FR-PRD-05; list: IMS-12, FR-PRD-06). No DELETE route on purpose (BR-14)
// Read = all roles, write = Administrator + Store Staff
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Post() // 201 by default; req.user is set by the global AuthGuard
  @Roles(UserRole.Administrator, UserRole.StoreStaff)
  create(@Body() dto: CreateProductDto, @Req() req: { user: AuthUserResponse }) {
    return this.productsService.create(dto, BigInt(req.user.id));
  }

  // IMS-12 | FR-PRD-06: ?q=&categoryId=&status=&lowStock=&sort=&order=&page=&pageSize=
  // No @Roles: every logged-in role reads the catalog (engineering spec section 4: "Read all").
  // The role decides what is shown: Sales Staff gets active products only and no purchase price
  @Get()
  findAll(@Query() query: ListProductsQueryDto, @Req() req: { user: AuthUserResponse }) {
    return this.productsService.findAll(query, req.user.role);
  }

  // Read by all roles; Sales Staff gets no purchase price (BA decision on IMS-12)
  @Get(':id')
  findOne(@RawParam('id', ParseIdPipe) id: number, @Req() req: { user: AuthUserResponse }) {
    return this.productsService.findOne(id, req.user.role);
  }

  @Patch(':id')
  @Roles(UserRole.Administrator, UserRole.StoreStaff)
  update(
    @RawParam('id', ParseIdPipe) id: number,
    @Body() dto: UpdateProductDto,
    @Req() req: { user: AuthUserResponse },
  ) {
    return this.productsService.update(id, dto, BigInt(req.user.id));
  }
}
