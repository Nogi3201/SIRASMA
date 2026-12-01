import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateGroupDto {
  @IsString()
  @IsOptional()
  @MaxLength(40)
  occupancyType?: string;
}

export class InviteMemberDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  identifier!: string; // NIM atau email mahasiswi
}

export class RespondInvitationDto {
  @IsEnum(['ACCEPT', 'REJECT'])
  action!: 'ACCEPT' | 'REJECT';
}

export class JoinByCodeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  invitationCode!: string;
}

export class AssignGroupRoomDto {
  @IsUUID()
  roomId!: string;

  @IsString()
  @IsOptional()
  @MaxLength(40)
  occupancyType?: string;
}
