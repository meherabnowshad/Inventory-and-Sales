import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class LoginDto {
  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Send this or username' })
  usernameOrEmail?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional()
  username?: string;

  @IsString()
  @IsNotEmpty({ message: 'Password is required' })
  @ApiProperty()
  password!: string;

  getIdentifier(): string {
    const raw = this.usernameOrEmail ?? this.username ?? '';
    return raw.trim();
  }
}
