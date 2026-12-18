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
  NotContains,
  ValidateIf,
} from 'class-validator';

// A field that may be left out, but must not be sent as null
const OptionalNotNull = () => ValidateIf((_object, value) => value !== undefined);

// Body of PATCH /api/customers/:id (FR-CUS-02): edit, deactivate, reactivate
export class UpdateCustomerDto {
  @OptionalNotNull()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Customer name is required' })
  @IsNotEmpty({ message: 'Customer name is required' })
  @NotContains('\u0000', { message: 'Customer name contains an invalid character' })
  // Counts characters the way PostgreSQL does; MaxLength skips emoji selectors and allowed too many
  @Matches(/^[\s\S]{0,120}$/u, { message: 'Customer name must be 120 characters or fewer' })
  @ApiPropertyOptional({ maxLength: 120 })
  name?: string;

  @OptionalNotNull()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(/^01[0-9]{9}$/, { message: 'Phone must be 11 digits and start with 01' })
  @ApiPropertyOptional({ pattern: '^01[0-9]{9}$' })
  phone?: string;

  // null or blank clears the email
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(254, { message: 'Enter a valid email address' })
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254 })
  email?: string | null;

  // null or blank clears the address
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsString({ message: 'Address must be text' })
  @NotContains('\u0000', { message: 'Address contains an invalid character' })
  @Matches(/^[\s\S]{0,255}$/u, { message: 'Address must be 255 characters or fewer' })
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 255 })
  address?: string | null;

  @OptionalNotNull()
  @IsBoolean({ message: 'isActive must be true or false' })
  @ApiPropertyOptional()
  isActive?: boolean;
}
