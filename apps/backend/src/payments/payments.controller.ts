import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { user_role } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CsrfGuard } from '../auth/guards/csrf.guard.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import {
  CreateInvoiceDto,
  ManualPaymentDto,
  MidtransNotificationDto,
  PaymentFilterDto,
  ProcessRefundDto,
  RequestRefundDto,
  VerifyManualPaymentDto,
} from './dto.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  private readonly logger = new Logger(PaymentsController.name);

  constructor(private readonly service: PaymentsService) {}

  /**
   * Endpoint publik penerima webhook dari Midtrans.
   * Tidak menggunakan JwtAuthGuard atau CsrfGuard karena dipanggil langsung oleh server Midtrans.
   * Keamanan dijamin via verifikasi HMAC SHA-512 signature_key.
   */
  @Post('notification')
  @ApiOperation({ summary: 'Webhook notifikasi dari Midtrans (publik, verifikasi HMAC SHA-512)' })
  @ApiBody({ type: MidtransNotificationDto })
  @HttpCode(HttpStatus.OK)
  handleNotification(@Body() body: any) {
    this.logger.log(`[Midtrans Controller] Webhook notification received for order: ${body?.order_id}`);
    return this.service.handleNotification(body);
  }

  /**
   * Sinkronisasi aktif status transaksi langsung ke API Midtrans.
   * Digunakan oleh USER setelah menyelesaikan Snap, atau STAFF/ADMIN saat memeriksa status.
   */
  @Post('invoices/:id/sync')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(user_role.USER, user_role.STAFF, user_role.ADMIN)
  syncInvoice(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
  ) {
    this.logger.log(`[Midtrans Controller] Manual sync requested for invoice: ${id} by user: ${userId}`);
    return this.service.syncInvoice(id, userId, role);
  }

  /**
   * Mahasiswa menerbitkan atau mengambil invoice untuk reservasi mereka.
   */
  @Post('invoices')
  @ApiBearerAuth()
  @ApiSecurity('csrf-token')
  @UseGuards(JwtAuthGuard, RolesGuard, CsrfGuard)
  @Roles(user_role.USER, user_role.STAFF, user_role.ADMIN)
  createInvoice(@CurrentUser('sub') userId: string, @Body() dto: CreateInvoiceDto) {
    return this.service.createInvoice(userId, dto.reservationId);
  }

  /**
   * Mahasiswa melihat daftar seluruh tagihan mereka.
   */
  @Get('invoices/my')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(user_role.USER)
  myInvoices(@CurrentUser('sub') userId: string) {
    return this.service.myInvoices(userId);
  }

  /**
   * Melihat detail satu invoice.
   */
  @Get('invoices/:id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(user_role.USER, user_role.STAFF, user_role.ADMIN)
  getInvoice(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.service.getInvoice(id, userId, role);
  }

  /**
   * Membuat Midtrans Snap Token untuk invoice tertentu.
   */
  @Post('invoices/:id/snap-token')
  @ApiBearerAuth()
  @ApiSecurity('csrf-token')
  @UseGuards(JwtAuthGuard, RolesGuard, CsrfGuard)
  @Roles(user_role.USER)
  createSnapToken(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.service.createSnapToken(userId, id);
  }

  /**
   * Ringkasan analitik pembayaran untuk staf dan admin.
   */
  @Get('admin/summary')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  adminSummary() {
    return this.service.getAdminSummary();
  }

  /**
   * Daftar pembayaran dan tagihan untuk staf dan admin.
   */
  @Get('admin/list')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  adminList(@Query() query: PaymentFilterDto) {
    return this.service.getAdminPaymentList(query);
  }

  @Post('invoices/:id/manual')
  @ApiBearerAuth()
  @ApiSecurity('csrf-token')
  @UseGuards(JwtAuthGuard, RolesGuard, CsrfGuard)
  @Roles(user_role.USER)
  submitManual(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: ManualPaymentDto,
  ) {
    return this.service.submitManualPayment(userId, id, dto);
  }

  @Patch(':paymentId/verify')
  @ApiBearerAuth()
  @ApiSecurity('csrf-token')
  @UseGuards(JwtAuthGuard, RolesGuard, CsrfGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  verifyManual(
    @Param('paymentId') paymentId: string,
    @CurrentUser('sub') actorId: string,
    @Body() dto: VerifyManualPaymentDto,
  ) {
    return this.service.verifyManualPayment(paymentId, actorId, dto);
  }

  @Get('proofs/:proofId/file')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(user_role.USER, user_role.STAFF, user_role.ADMIN)
  async proofFile(
    @Param('proofId') proofId: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @Res() res: Response,
  ) {
    const file = await this.service.getProofFile(proofId, userId, role);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.content);
  }

  @Get(':paymentId/receipt')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(user_role.USER, user_role.STAFF, user_role.ADMIN)
  getReceipt(
    @Param('paymentId') paymentId: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.service.getReceipt(paymentId, userId, role);
  }

  @Post(':paymentId/refund')
  @ApiBearerAuth()
  @ApiSecurity('csrf-token')
  @UseGuards(JwtAuthGuard, RolesGuard, CsrfGuard)
  @Roles(user_role.USER, user_role.STAFF, user_role.ADMIN)
  requestRefund(
    @Param('paymentId') paymentId: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: RequestRefundDto,
  ) {
    return this.service.requestRefund(paymentId, userId, role, dto);
  }

  @Get('refunds')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(user_role.USER, user_role.STAFF, user_role.ADMIN)
  listRefunds(@CurrentUser('sub') userId: string, @CurrentUser('role') role: string) {
    return this.service.listRefunds(userId, role);
  }

  @Patch('refunds/:refundId')
  @ApiBearerAuth()
  @ApiSecurity('csrf-token')
  @UseGuards(JwtAuthGuard, RolesGuard, CsrfGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  processRefund(
    @Param('refundId') refundId: string,
    @CurrentUser('sub') actorId: string,
    @Body() dto: ProcessRefundDto,
  ) {
    return this.service.processRefund(refundId, actorId, dto);
  }
}
