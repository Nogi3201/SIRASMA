import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { waiting_queue_type } from '@prisma/client';

export class JoinWaitingListDto {
  @IsUUID()
  @IsOptional()
  buildingId?: string;

  @IsEnum(waiting_queue_type)
  @IsOptional()
  queueType?: waiting_queue_type;
}

export class OfferRoomDto {
  @IsUUID()
  roomId!: string;
}

export class RespondOfferDto {
  @IsEnum(['ACCEPT', 'REJECT'])
  action!: 'ACCEPT' | 'REJECT';
}
