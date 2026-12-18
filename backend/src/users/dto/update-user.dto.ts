import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { UserRole } from '../../auth/constants/roles';

export class UpdateUserDto {
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @ApiPropertyOptional({ maxLength: 120 })
  name?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail()
  @MaxLength(254)
  @ApiPropertyOptional({ maxLength: 254 })
  email?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn([UserRole.Administrator, UserRole.SalesStaff, UserRole.StoreStaff])
  @ApiPropertyOptional({ enum: [UserRole.Administrator, UserRole.SalesStaff, UserRole.StoreStaff] })
  role?: UserRole;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  @ApiPropertyOptional()
  isActive?: boolean;
}
