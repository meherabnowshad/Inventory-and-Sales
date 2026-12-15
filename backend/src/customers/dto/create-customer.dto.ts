import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  NotContains,
} from 'class-validator';

// Body of POST /api/customers (FR-CUS-01), used by customers.controller.ts
export class CreateCustomerDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Customer name is required' })
  @IsNotEmpty({ message: 'Customer name is required' })
  @NotContains('\u0000', { message: 'Customer name contains an invalid character' })
  // Counts characters the way PostgreSQL does; MaxLength skips emoji selectors and allowed too many
  @Matches(/^[\s\S]{0,120}$/u, { message: 'Customer name must be 120 characters or fewer' })
  name: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(/^01[0-9]{9}$/, { message: 'Phone must be 11 digits and start with 01' })
  phone: string;

  // Blank text becomes null, so an empty form field is not treated as a wrong email
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(254, { message: 'Enter a valid email address' })
  email?: string | null;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsString({ message: 'Address must be text' })
  @NotContains('\u0000', { message: 'Address contains an invalid character' })
  @Matches(/^[\s\S]{0,255}$/u, { message: 'Address must be 255 characters or fewer' })
  address?: string | null;
}
