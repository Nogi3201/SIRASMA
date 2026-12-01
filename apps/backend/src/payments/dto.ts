import { Type } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { proof_status, refund_status } from '@prisma/client';

export class CreateInvoiceDto {
  @IsUUID()
  @IsNotEmpty()
  reservationId!: string;
}

export class CreateSnapTokenDto {
  @IsUUID()
  @IsNotEmpty()
  invoiceId!: string;
}

export class MidtransNotificationDto {
  @IsString()
  @IsNotEmpty()
  order_id!: string;

  @IsString()
  @IsNotEmpty()
  status_code!: string;

  @IsString()
  @IsNotEmpty()
  gross_amount!: string;

  @IsString()
  @IsNotEmpty()
  signature_key!: string;

  @IsString()
  @IsNotEmpty()
  transaction_status!: string;

  @IsString()
  @IsOptional()
  fraud_status?: string;

  @IsString()
  @IsOptional()
  payment_type?: string;

  @IsString()
  @IsOptional()
  transaction_id?: string;

  @IsString()
  @IsOptional()
  status_message?: string;

  @IsString()
  @IsOptional()
  transaction_time?: string;
}

export class PaymentFilterDto {
  @IsString()
  @IsOptional()
  status?: string;

  @IsString()
  @IsOptional()
  search?: string;
}

export class ManualPaymentDto {
  @IsString()
  @IsNotEmpty()
  fileBase64!: string;

  @IsString()
  @IsOptional()
  @MaxLength(180)
  providerReference?: string;
}

export class VerifyManualPaymentDto {
  @IsEnum(proof_status)
  status!: proof_status;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  reason?: string;
}

export class RequestRefundDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @IsOptional()
  amount?: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ProcessRefundDto {
  @IsEnum(refund_status)
  status!: refund_status;

  @IsString()
  @IsOptional()
  @MaxLength(180)
  providerReference?: string;
}
