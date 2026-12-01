import { IsDateString, IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { check_out_status, request_status, room_status } from '@prisma/client';

export class CheckoutDto {
  @IsString()
  @IsOptional()
  @MaxLength(500)
  reason?: string;
}

export class CheckoutReviewDto {
  @IsEnum(check_out_status)
  status!: check_out_status;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  notes?: string;

  @IsEnum(room_status)
  @IsOptional()
  roomStatus?: room_status;
}

export class RoomTransferDto {
  @IsUUID()
  reservationId!: string;

  @IsUUID()
  targetRoomId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class HousingExtensionDto {
  @IsUUID()
  reservationId!: string;

  @IsDateString()
  requestedEnd!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ReviewOperationalRequestDto {
  @IsEnum(request_status)
  status!: request_status;
}
