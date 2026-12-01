import { IsDateString, IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { reservation_status } from '@prisma/client';

export class CreateReservationDto {
  @IsUUID()
  roomId!: string;

  @IsString()
  @IsOptional()
  @MaxLength(40)
  occupancyType?: string;

  @IsDateString()
  @IsOptional()
  checkInDate?: string;

  @IsDateString()
  @IsOptional()
  checkOutDate?: string;
}

export class UpdateReservationStatusDto {
  @IsEnum(reservation_status)
  status!: reservation_status;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  reason?: string;
}
