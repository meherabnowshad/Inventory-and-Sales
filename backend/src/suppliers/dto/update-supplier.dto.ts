import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

// Skip omitted fields, but still validate explicitly sent null values.
const OptionalNotNull = () => ValidateIf((_object, value) => value !== undefined);

export class UpdateSupplierDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Supplier name is required' })
  @MaxLength(120, { message: 'Supplier name must be 120 characters or fewer' })
  @ApiPropertyOptional({ maxLength: 120 })
  name?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsString()
  @MaxLength(120)
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 120 })
  contactPerson?: string | null;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(/^01[0-9]{9}$/, { message: 'Phone must be 11 digits and start with 01' })
  @ApiPropertyOptional({ pattern: '^01[0-9]{9}$' })
  phone?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(254, { message: 'Enter a valid email address' })
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254 })
  email?: string | null;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsString()
  @MaxLength(255)
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 255 })
  address?: string | null;

  @OptionalNotNull()
  @IsBoolean()
  @ApiPropertyOptional()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional()
  confirmDuplicate?: boolean;
}
