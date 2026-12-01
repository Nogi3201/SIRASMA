import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  assignment_status,
  invoice_status,
  payment_method,
  payment_status,
  proof_status,
  rate_billing_cycle,
  refund_status,
  reservation_status,
  user_role,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import midtransClient from 'midtrans-client';
import { PrismaService } from '../prisma/prisma.service.js';
import { ManualPaymentDto, ProcessRefundDto, RequestRefundDto, VerifyManualPaymentDto } from './dto.js';

const MAX_PROOF_SIZE = 5 * 1024 * 1024;
const PROOF_ROOT = join(process.cwd(), 'storage', 'payment-proofs');
const proofSignatures: Record<string, { extension: string; valid: (value: Buffer) => boolean }> = {
  'image/jpeg': { extension: 'jpg', valid: (v) => v.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  'image/png': { extension: 'png', valid: (v) => v.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'application/pdf': { extension: 'pdf', valid: (v) => v.subarray(0, 5).toString() === '%PDF-' },
};

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Helper untuk mendapatkan instance Snap client Midtrans.
   */
  private getSnapClient() {
    const serverKey = (process.env.MIDTRANS_SERVER_KEY || '').trim().replace(/^["']|["']$/g, '');
    const clientKey = (process.env.MIDTRANS_CLIENT_KEY || '').trim().replace(/^["']|["']$/g, '');
    const isProduction = process.env.MIDTRANS_IS_PRODUCTION === 'true';

    if (!serverKey || serverKey.includes('your_server_key_here')) {
      throw new BadRequestException(
        'MIDTRANS_SERVER_KEY di .env masih menggunakan nilai contoh (placeholder). Isi dengan Server Key Midtrans Sandbox asli di .env, atau gunakan metode Transfer Bank Manual.',
      );
    }

    return new (midtransClient as any).Snap({
      isProduction,
      serverKey,
      clientKey,
    });
  }

  /**
   * Hitung dan verifikasi signature key dari notifikasi Midtrans.
   * Format resmi Midtrans: SHA512(order_id + status_code + gross_amount + ServerKey)
   */
  verifySignature(
    orderId: string,
    statusCode: string,
    grossAmount: string,
    signatureKey: string,
  ): boolean {
    const serverKey = (process.env.MIDTRANS_SERVER_KEY || '').trim().replace(/^["']|["']$/g, '');
    if (!serverKey || !signatureKey) return false;

    const ord = String(orderId).trim();
    const sc = String(statusCode).trim();
    const ga = String(grossAmount).trim();

    // 1. Format persis seperti yang dikirim
    const raw1 = `${ord}${sc}${ga}${serverKey}`;
    const hash1 = createHash('sha512').update(raw1).digest('hex');
    if (hash1.toLowerCase() === signatureKey.trim().toLowerCase()) return true;

    // 2. Toleransi desimal jika Midtrans mengirim integer atau .00
    const gaWithDec = ga.includes('.') ? ga : `${ga}.00`;
    const raw2 = `${ord}${sc}${gaWithDec}${serverKey}`;
    const hash2 = createHash('sha512').update(raw2).digest('hex');
    if (hash2.toLowerCase() === signatureKey.trim().toLowerCase()) return true;

    const gaWithoutDec = ga.replace(/\.00$/, '');
    const raw3 = `${ord}${sc}${gaWithoutDec}${serverKey}`;
    const hash3 = createHash('sha512').update(raw3).digest('hex');
    return hash3.toLowerCase() === signatureKey.trim().toLowerCase();
  }

  /**
   * Membuat tagihan (Invoice) untuk reservasi mahasiswa.
   * Nominal diambil dari database (room_rates), BUKAN dari input user.
   * Bersifat idempoten: jika tagihan aktif sudah ada, kembalikan tagihan yang ada.
   */
  async createInvoice(userId: string, reservationId: string) {
    const profile = await this.prisma.student_profiles.findUnique({
      where: { user_id: userId },
    });

    const reservation = await this.prisma.reservations.findUnique({
      where: { id: reservationId },
      include: {
        room_assignments: {
          include: {
            rooms: {
              include: {
                buildings: true,
                room_rates: {
                  orderBy: { effective_from: 'desc' },
                },
              },
            },
          },
        },
      },
    });

    if (!reservation) {
      throw new NotFoundException('Data reservasi tidak ditemukan.');
    }

    if (profile && reservation.student_id !== profile.id) {
      throw new ForbiddenException('Anda tidak memiliki akses ke reservasi ini.');
    }

    if (
      reservation.status === reservation_status.CANCELLED ||
      reservation.status === reservation_status.EXPIRED
    ) {
      throw new BadRequestException('Reservasi ini sudah dibatalkan atau kedaluwarsa.');
    }

    // Periksa apakah sudah ada invoice untuk reservasi ini
    const existingInvoice = await this.prisma.invoices.findFirst({
      where: {
        reservation_id: reservationId,
        status: { in: [invoice_status.ISSUED, invoice_status.PAID] },
      },
      include: {
        invoice_items: true,
        payments: { orderBy: { created_at: 'desc' } },
      },
    });

    if (existingInvoice) {
      if (existingInvoice.status === invoice_status.PAID) {
        throw new ConflictException('Tagihan untuk reservasi ini sudah lunas.');
      }
      return existingInvoice;
    }

    // Tentukan nominal dari database room_rates (tanpa harga hardcoded)
    const roomAssignment = reservation.room_assignments.find(
      (ra) => ra.status === assignment_status.RESERVED || ra.status === assignment_status.OCCUPIED,
    ) || reservation.room_assignments[0];

    if (!roomAssignment?.rooms) {
      throw new BadRequestException('Reservasi belum memiliki alokasi kamar.');
    }

    const room = roomAssignment.rooms;
    const roomDesc = `${room.buildings.name} - Kamar ${room.room_number}`;
    const activeRates = room.room_rates.filter((r) => !r.effective_until || new Date(r.effective_until) > new Date());
    const matchedRate = reservation.occupancy_type
      ? activeRates.find((r) => r.occupancy_type === reservation.occupancy_type) ?? activeRates[0]
      : activeRates[0];

    if (!matchedRate) {
      throw new BadRequestException(`Tarif aktif untuk ${roomDesc} belum dikonfigurasi di database.`);
    }

    const unitAmount = Number(matchedRate.amount);
    const quantity =
      matchedRate.billing_cycle === rate_billing_cycle.PER_NIGHT
        ? Math.max(1, reservation.duration_nights ?? 1)
        : 1;
    const nominal = unitAmount * quantity;
    const itemDesc =
      matchedRate.billing_cycle === rate_billing_cycle.PER_NIGHT
        ? `Biaya Sewa Harian (${quantity} Malam): ${roomDesc}`
        : `Biaya Sewa Asrama (${matchedRate.label || matchedRate.occupancy_type}): ${roomDesc}`;

    const now = new Date();
    const invoiceNumber = `INV-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${reservation.id.slice(0, 4).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 jam batas bayar

    return this.prisma.$transaction(async (tx) => {
      const invoice = await tx.invoices.create({
        data: {
          reservation_id: reservation.id,
          invoice_number: invoiceNumber,
          amount: nominal,
          currency: 'IDR',
          status: invoice_status.ISSUED,
          issued_at: now,
          due_at: dueAt,
        },
      });

      await tx.invoice_items.create({
        data: {
          invoice_id: invoice.id,
          description: itemDesc,
          quantity,
          unit_amount: unitAmount,
          line_total: nominal,
        },
      });

      // Update status reservasi ke PENDING_PAYMENT jika belum
      if (
        reservation.status === reservation_status.SUBMITTED ||
        reservation.status === reservation_status.PENDING_DOCUMENTS ||
        reservation.status === reservation_status.ALLOCATED
      ) {
        await tx.reservations.update({
          where: { id: reservation.id },
          data: { status: reservation_status.PENDING_PAYMENT, payment_deadline: dueAt },
        });

        await tx.reservation_status_histories.create({
          data: {
            reservation_id: reservation.id,
            old_status: reservation.status,
            new_status: reservation_status.PENDING_PAYMENT,
            changed_by: userId,
            reason: 'Tagihan pembayaran diterbitkan.',
          },
        });
      }

      await tx.audit_logs.create({
        data: {
          user_id: userId,
          action: 'CREATE_INVOICE',
          entity_type: 'invoice',
          entity_id: invoice.id,
          new_values: { invoiceNumber, amount: nominal },
          result: 'SUCCESS',
        },
      });

      return tx.invoices.findUnique({
        where: { id: invoice.id },
        include: {
          invoice_items: true,
          payments: true,
        },
      });
    });
  }

  /**
   * Mengambil daftar invoice milik mahasiswa yang login.
   */
  async myInvoices(userId: string) {
    const profile = await this.prisma.student_profiles.findUnique({
      where: { user_id: userId },
    });
    if (!profile) throw new ForbiddenException('Profil mahasiswa tidak ditemukan.');

    return this.prisma.invoices.findMany({
      where: {
        reservations: {
          student_id: profile.id,
        },
      },
      include: {
        invoice_items: true,
        payments: {
          orderBy: { created_at: 'desc' },
          include: { payment_proofs: true, receipts: true, refunds: true },
        },
        reservations: {
          include: {
            academic_periods: true,
            room_assignments: {
              include: {
                rooms: {
                  include: {
                    buildings: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  /**
   * Mengambil detail satu invoice berdasarkan ID.
   */
  async getInvoice(id: string, userId: string, role: string) {
    const invoice = await this.prisma.invoices.findUnique({
      where: { id },
      include: {
        invoice_items: true,
        payments: {
          orderBy: { created_at: 'desc' },
          include: { payment_proofs: true, receipts: true, refunds: true },
        },
        reservations: {
          include: {
            student_profiles: {
              include: { users: { select: { email: true, phone_number: true } } },
            },
            academic_periods: true,
            room_assignments: {
              include: {
                rooms: {
                  include: { buildings: true },
                },
              },
            },
          },
        },
      },
    });

    if (!invoice) throw new NotFoundException('Invoice tidak ditemukan.');

    if (role === user_role.USER && invoice.reservations.student_profiles.user_id !== userId) {
      throw new ForbiddenException('Anda tidak berhak melihat invoice ini.');
    }

    return invoice;
  }

  /**
   * Membuat Midtrans Snap Token untuk invoice tertentu.
   * Server Key disimpan di backend dan tidak pernah dikirim ke frontend.
   */
  async createSnapToken(userId: string, invoiceId: string) {
    const invoice = await this.prisma.invoices.findUnique({
      where: { id: invoiceId },
      include: {
        invoice_items: true,
        reservations: {
          include: {
            student_profiles: {
              include: { users: true },
            },
          },
        },
      },
    });

    if (!invoice) throw new NotFoundException('Tagihan tidak ditemukan.');

    if (invoice.reservations.student_profiles.user_id !== userId) {
      throw new ForbiddenException('Anda tidak berhak melakukan pembayaran untuk tagihan ini.');
    }

    if (invoice.status === invoice_status.PAID) {
      throw new BadRequestException('Tagihan ini sudah lunas.');
    }

    if (
      invoice.status === invoice_status.CANCELLED ||
      invoice.status === invoice_status.EXPIRED
    ) {
      throw new BadRequestException('Status tagihan tidak valid untuk pembayaran.');
    }

    const snap = this.getSnapClient();

    // Buat record pembayaran PENDING baru untuk percobaan ini
    const payment = await this.prisma.payments.create({
      data: {
        invoice_id: invoice.id,
        method: payment_method.GATEWAY,
        status: payment_status.PENDING,
        amount: invoice.amount,
        provider_name: 'MIDTRANS',
        idempotency_key: `PAY-${invoice.id}-${Date.now()}`,
      },
    });

    const student = invoice.reservations.student_profiles;
    const parameter = {
      transaction_details: {
        order_id: payment.id,
        gross_amount: Math.round(Number(invoice.amount)),
      },
      customer_details: {
        first_name: student.full_name,
        email: student.users.email,
        phone: student.users.phone_number || undefined,
      },
      item_details: invoice.invoice_items.map((item) => ({
        id: item.id.slice(0, 50),
        price: Math.round(Number(item.unit_amount)),
        quantity: Math.max(1, Math.round(Number(item.quantity))),
        name: item.description.slice(0, 50),
      })),
    };

    try {
      this.logger.log(`[Midtrans Snap] Creating transaction for payment ${payment.id}, gross_amount: ${parameter.transaction_details.gross_amount}`);
      const snapResponse = await snap.createTransaction(parameter);

      // Simpan provider_reference dengan payment.id/order_id
      await this.prisma.payments.update({
        where: { id: payment.id },
        data: { provider_reference: payment.id },
      });

      return {
        token: snapResponse.token,
        redirectUrl: snapResponse.redirect_url,
        paymentId: payment.id,
        orderId: payment.id,
      };
    } catch (err: any) {
      this.logger.error(`[Midtrans Snap] Failed to create transaction for payment ${payment.id}: ${err?.message}`);
      await this.prisma.payments.update({
        where: { id: payment.id },
        data: {
          status: payment_status.FAILED,
          failure_reason: err?.message || 'Gagal membuat transaksi di Midtrans',
        },
      });
      throw new BadRequestException(
        err?.ApiResponse?.status_message || err?.message || 'Gagal menghubungkan ke Midtrans Snap.',
      );
    }
  }

  /**
   * Logika inti pemrosesan status pembayaran dari Midtrans (Webhook maupun Direct Sync).
   * Menjamin konsistensi database: Payment -> Invoice -> Reservation -> History & Audit.
   */
  private async processPaymentStatus(
    payment: any,
    payload: {
      transaction_status: string;
      fraud_status?: string;
      payment_type?: string;
      transaction_id?: string;
      status_message?: string;
      gross_amount?: string;
      order_id?: string;
    },
  ) {
    const {
      transaction_status,
      fraud_status,
      payment_type,
      transaction_id,
      status_message,
      gross_amount,
      order_id,
    } = payload;

    let nextStatus: payment_status = payment_status.PENDING;
    let isSuccess = false;

    if (transaction_status === 'capture') {
      if (fraud_status === 'accept') {
        nextStatus = payment_status.SUCCEEDED;
        isSuccess = true;
      } else if (fraud_status === 'challenge') {
        nextStatus = payment_status.PROCESSING;
      }
    } else if (transaction_status === 'settlement') {
      nextStatus = payment_status.SUCCEEDED;
      isSuccess = true;
    } else if (
      transaction_status === 'cancel' ||
      transaction_status === 'deny' ||
      transaction_status === 'expire' ||
      transaction_status === 'refund' ||
      transaction_status === 'partial_refund' ||
      transaction_status === 'chargeback' ||
      transaction_status === 'partial_chargeback'
    ) {
      nextStatus = transaction_status === 'expire' ? payment_status.FAILED : payment_status.CANCELLED;
    } else if (transaction_status === 'pending') {
      nextStatus = payment_status.PENDING;
    }

    return this.prisma.$transaction(async (tx) => {
      const current = await tx.payments.findUnique({
        where: { id: payment.id },
      });

      if (!current) throw new NotFoundException('Data pembayaran tidak ditemukan.');

      // Idempotency: Jika status di database sudah SUCCEEDED, abaikan proses ulang
      if (current.status === payment_status.SUCCEEDED) {
        this.logger.log(`[Midtrans Idempotent] Payment ${payment.id} already SUCCEEDED. Skipping duplicate execution.`);
        return { success: true, status: current.status, message: 'Pembayaran sudah berstatus SUCCEEDED sebelumnya.' };
      }

      await tx.payments.update({
        where: { id: payment.id },
        data: {
          status: nextStatus,
          paid_at: isSuccess ? new Date() : current.paid_at,
          failure_reason: isSuccess ? null : status_message || transaction_status,
          provider_reference: transaction_id || current.provider_reference || payment.id,
        },
      });

      if (isSuccess) {
        // Update status Invoice ke PAID
        await tx.invoices.update({
          where: { id: payment.invoice_id },
          data: {
            status: invoice_status.PAID,
            paid_at: new Date(),
          },
        });

        // Update status Reservasi ke CONFIRMED
        const reservationId = payment.invoices.reservation_id;
        const currentReservation = await tx.reservations.findUnique({
          where: { id: reservationId },
        });

        if (currentReservation && currentReservation.status !== reservation_status.CONFIRMED) {
          await tx.reservations.update({
            where: { id: reservationId },
            data: { status: reservation_status.CONFIRMED },
          });

          await tx.reservation_status_histories.create({
            data: {
              reservation_id: reservationId,
              old_status: currentReservation.status,
              new_status: reservation_status.CONFIRMED,
              reason: `Pembayaran Midtrans berhasil via ${payment_type || 'GATEWAY'}.`,
            },
          });
        }

        await tx.audit_logs.create({
          data: {
            action: 'PAYMENT_CONFIRMED',
            entity_type: 'payment',
            entity_id: payment.id,
            new_values: {
              orderId: order_id || payment.id,
              grossAmount: gross_amount,
              paymentType: payment_type,
              transactionStatus: transaction_status,
            },
            result: 'SUCCESS',
          },
        });

        await this.ensureReceiptTx(tx, payment.id);

        this.logger.log(
          `[Midtrans Success] Payment ${payment.id} -> SUCCEEDED, Invoice ${payment.invoice_id} -> PAID, Reservation ${payment.invoices.reservation_id} -> CONFIRMED`,
        );
      } else {
        this.logger.log(`[Midtrans Status] Payment ${payment.id} status updated to: ${nextStatus}`);
      }

      return { success: true, status: nextStatus };
    });
  }

  /**
   * Menangani notifikasi webhook Midtrans dengan verifikasi signature dan idempotency.
   */
  async handleNotification(notification: any) {
    const {
      order_id,
      status_code,
      gross_amount,
      signature_key,
      transaction_status,
      fraud_status,
      payment_type,
      transaction_id,
      status_message,
    } = notification || {};

    this.logger.log(
      `[Midtrans Webhook] Received webhook: order_id=${order_id}, status=${transaction_status}, gross_amount=${gross_amount}, type=${payment_type}`,
    );

    if (!order_id || !status_code || !gross_amount || !signature_key) {
      this.logger.warn(`[Midtrans Webhook] Rejected: Incomplete notification payload for order_id: ${order_id}`);
      throw new BadRequestException('Payload notifikasi Midtrans tidak lengkap.');
    }

    const isValidSignature = this.verifySignature(
      order_id,
      status_code,
      gross_amount,
      signature_key,
    );

    if (!isValidSignature) {
      this.logger.warn(`[Midtrans Webhook] Rejected: Invalid signature key for order_id: ${order_id}`);
      throw new UnauthorizedException('Signature notifikasi Midtrans tidak valid.');
    }

    // Cari payment record (dukung UUID order_id maupun order_id string lainnya)
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(order_id);
    const payment = await this.prisma.payments.findFirst({
      where: {
        OR: [
          ...(isUuid ? [{ id: order_id }] : []),
          { provider_reference: order_id },
          { idempotency_key: order_id },
          { invoices: { invoice_number: order_id } },
        ],
      },
      include: {
        invoices: {
          include: {
            reservations: true,
          },
        },
      },
    });

    if (!payment) {
      this.logger.error(`[Midtrans Webhook] Payment not found for order_id: ${order_id}`);
      throw new NotFoundException(`Pembayaran dengan order_id ${order_id} tidak ditemukan.`);
    }

    const parsedGross = Number(gross_amount);
    const expectedAmount = Number(payment.amount);
    if (!Number.isFinite(parsedGross) || Math.abs(parsedGross - expectedAmount) > 0.01) {
      this.logger.warn(
        `[Midtrans Webhook] Rejected: Amount mismatch for order_id=${order_id}. Expected=${expectedAmount}, Received=${gross_amount}`,
      );
      throw new BadRequestException('Nominal pembayaran Midtrans tidak sesuai dengan jumlah tagihan.');
    }

    return this.processPaymentStatus(payment, {
      transaction_status,
      fraud_status,
      payment_type,
      transaction_id,
      status_message,
      gross_amount,
      order_id,
    });
  }

  /**
   * Melakukan sinkronisasi aktif status transaksi langsung dari Midtrans API Sandbox.
   * Endpoint ini memverifikasi status resmi langsung ke server Midtrans (tanpa bergantung pada kedatangan webhook).
   */
  async syncInvoice(invoiceId: string, userId: string, role: string) {
    const invoice = await this.prisma.invoices.findUnique({
      where: { id: invoiceId },
      include: {
        payments: { orderBy: { created_at: 'desc' } },
        reservations: {
          include: {
            student_profiles: true,
          },
        },
      },
    });

    if (!invoice) throw new NotFoundException('Tagihan tidak ditemukan.');

    if (role === user_role.USER && invoice.reservations.student_profiles.user_id !== userId) {
      throw new ForbiddenException('Anda tidak berhak menyinkronkan tagihan ini.');
    }

    // Ambil pembayaran terakhir
    const latestPayment = invoice.payments[0];
    if (!latestPayment) {
      return { success: true, message: 'Belum ada transaksi pembayaran yang dicoba.', invoice };
    }

    if (latestPayment.status === payment_status.SUCCEEDED && invoice.status === invoice_status.PAID) {
      return { success: true, message: 'Tagihan sudah berstatus lunas.', invoice };
    }

    const snap = this.getSnapClient();
    try {
      this.logger.log(`[Midtrans Sync] Checking status directly from Midtrans API for order: ${latestPayment.id}`);
      const statusResponse = await snap.transaction.status(latestPayment.id);

      this.logger.log(
        `[Midtrans Sync] Midtrans API responded: order_id=${statusResponse?.order_id}, status=${statusResponse?.transaction_status}, fraud=${statusResponse?.fraud_status}`,
      );

      // Muat ulang payment dengan relasi invoice dan reservasi
      const fullPayment = await this.prisma.payments.findUnique({
        where: { id: latestPayment.id },
        include: {
          invoices: {
            include: {
              reservations: true,
            },
          },
        },
      });

      if (fullPayment && statusResponse?.transaction_status) {
        await this.processPaymentStatus(fullPayment, statusResponse);
      }

      // Ambil data invoice terbaru setelah sinkronisasi
      const refreshedInvoice = await this.getInvoice(invoiceId, userId, role);
      return {
        success: true,
        message: `Sinkronisasi berhasil: status ${statusResponse?.transaction_status}`,
        invoice: refreshedInvoice,
      };
    } catch (err: any) {
      this.logger.warn(`[Midtrans Sync] Failed to get transaction status from Midtrans: ${err?.message}`);
      return {
        success: false,
        message: err?.ApiResponse?.status_message || err?.message || 'Gagal memeriksa status ke Midtrans.',
        invoice,
      };
    }
  }

  /**
   * Ringkasan analitik pembayaran untuk dashboard ADMIN dan STAFF.
   */
  async getAdminSummary() {
    const [
      totalInvoices,
      paidInvoices,
      pendingInvoices,
      totalPayments,
      succeededPayments,
      pendingPayments,
      failedPayments,
      recentPayments,
    ] = await Promise.all([
      this.prisma.invoices.count(),
      this.prisma.invoices.count({ where: { status: invoice_status.PAID } }),
      this.prisma.invoices.count({ where: { status: invoice_status.ISSUED } }),
      this.prisma.payments.count(),
      this.prisma.payments.count({ where: { status: payment_status.SUCCEEDED } }),
      this.prisma.payments.count({ where: { status: payment_status.PENDING } }),
      this.prisma.payments.count({
        where: { status: { in: [payment_status.FAILED, payment_status.CANCELLED] } },
      }),
      this.prisma.payments.findMany({
        take: 10,
        orderBy: { created_at: 'desc' },
        include: {
          invoices: {
            include: {
              reservations: {
                include: {
                  student_profiles: true,
                },
              },
            },
          },
        },
      }),
    ]);

    const aggregatePaid = await this.prisma.invoices.aggregate({
      where: { status: invoice_status.PAID },
      _sum: { amount: true },
    });

    const aggregatePending = await this.prisma.invoices.aggregate({
      where: { status: invoice_status.ISSUED },
      _sum: { amount: true },
    });

    return {
      totalInvoices,
      paidInvoices,
      pendingInvoices,
      totalPayments,
      succeededPayments,
      pendingPayments,
      failedPayments,
      totalPaidAmount: Number(aggregatePaid._sum.amount ?? 0),
      totalPendingAmount: Number(aggregatePending._sum.amount ?? 0),
      recentPayments,
    };
  }

  /**
   * Daftar seluruh invoice dan pembayaran untuk ADMIN dan STAFF.
   */
  async getAdminPaymentList(query: { status?: string; search?: string }) {
    const where: any = {};

    if (query.status && query.status !== 'ALL') {
      where.status = query.status as invoice_status;
    }

    if (query.search?.trim()) {
      const q = query.search.trim();
      where.OR = [
        { invoice_number: { contains: q, mode: 'insensitive' } },
        {
          reservations: {
            student_profiles: {
              OR: [
                { full_name: { contains: q, mode: 'insensitive' } },
                { nim: { contains: q, mode: 'insensitive' } },
              ],
            },
          },
        },
      ];
    }

    return this.prisma.invoices.findMany({
      where,
      include: {
        invoice_items: true,
        payments: {
          orderBy: { created_at: 'desc' },
          include: { payment_proofs: true, receipts: true, refunds: true },
        },
        reservations: {
          include: {
            student_profiles: true,
            academic_periods: true,
            room_assignments: {
              include: {
                rooms: {
                  include: { buildings: true },
                },
              },
            },
          },
        },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  // ===========================================================================
  // MANUAL TRANSFER PROOF, RECEIPTS (KWITANSI), & REFUNDS
  // ===========================================================================
  async submitManualPayment(userId: string, invoiceId: string, dto: ManualPaymentDto) {
    const invoice = await this.prisma.invoices.findUnique({
      where: { id: invoiceId },
      include: { reservations: { include: { student_profiles: true } } },
    });
    if (!invoice) throw new NotFoundException('Tagihan tidak ditemukan.');
    if (invoice.reservations.student_profiles.user_id !== userId) {
      throw new ForbiddenException('Anda tidak berhak mengunggah bukti untuk tagihan ini.');
    }
    if (invoice.status === invoice_status.PAID) {
      throw new ConflictException('Tagihan ini sudah berstatus lunas.');
    }

    const raw = dto.fileBase64.replace(/^data:[^;]+;base64,/, '');
    let content: Buffer;
    try {
      content = Buffer.from(raw, 'base64');
    } catch {
      throw new BadRequestException('Berkas bukti transfer tidak valid.');
    }
    if (!content.length || content.length > MAX_PROOF_SIZE) {
      throw new BadRequestException('Ukuran berkas harus antara 1 byte dan 5 MB.');
    }
    const sig = Object.values(proofSignatures).find((item) => item.valid(content));
    if (!sig) {
      throw new BadRequestException('Format bukti transfer harus JPG, PNG, atau PDF yang valid.');
    }

    const safeName = `${invoiceId}-${randomUUID()}.${sig.extension}`;
    await mkdir(PROOF_ROOT, { recursive: true });
    await writeFile(join(PROOF_ROOT, safeName), content, { flag: 'wx', mode: 0o600 });

    return this.prisma.$transaction(async (tx) => {
      const payment = await tx.payments.create({
        data: {
          invoice_id: invoice.id,
          method: payment_method.BANK_TRANSFER_MANUAL,
          status: payment_status.PENDING,
          amount: invoice.amount,
          provider_name: 'BNI_MANUAL',
          provider_reference: dto.providerReference?.trim() || null,
          idempotency_key: `MANUAL-${invoice.id}-${Date.now()}`,
        },
      });

      const proof = await tx.payment_proofs.create({
        data: {
          payment_id: payment.id,
          file_path: safeName,
          status: proof_status.PENDING,
        },
      });

      await tx.audit_logs.create({
        data: {
          user_id: userId,
          action: 'SUBMIT_MANUAL_PAYMENT',
          entity_type: 'payment',
          entity_id: payment.id,
          new_values: { invoiceId, amount: Number(invoice.amount), proofId: proof.id },
          result: 'SUCCESS',
        },
      });

      return { payment, proof };
    });
  }

  async verifyManualPayment(paymentId: string, actorId: string, dto: VerifyManualPaymentDto) {
    if (dto.status === proof_status.PENDING) {
      throw new BadRequestException('Status verifikasi harus APPROVED atau REJECTED.');
    }
    if (dto.status === proof_status.REJECTED && !dto.reason?.trim()) {
      throw new BadRequestException('Alasan penolakan bukti transfer wajib diisi.');
    }

    return this.prisma.$transaction(async (tx) => {
      const payment = await tx.payments.findUnique({
        where: { id: paymentId },
        include: { invoices: { include: { reservations: true } }, payment_proofs: true },
      });
      if (!payment) throw new NotFoundException('Pembayaran tidak ditemukan.');
      if (payment.status === payment_status.SUCCEEDED) {
        throw new ConflictException('Pembayaran ini sudah diverifikasi lunas.');
      }

      const now = new Date();
      await tx.payment_proofs.updateMany({
        where: { payment_id: paymentId, status: proof_status.PENDING },
        data: {
          status: dto.status,
          verified_by: actorId,
          reviewed_at: now,
          rejection_reason: dto.status === proof_status.REJECTED ? dto.reason!.trim() : null,
        },
      });

      if (dto.status === proof_status.REJECTED) {
        await tx.payments.update({
          where: { id: paymentId },
          data: {
            status: payment_status.REJECTED,
            verified_by: actorId,
            verified_at: now,
            failure_reason: dto.reason!.trim(),
          },
        });
        return { success: true, status: payment_status.REJECTED };
      }

      await tx.payments.update({
        where: { id: paymentId },
        data: {
          status: payment_status.SUCCEEDED,
          paid_at: now,
          verified_by: actorId,
          verified_at: now,
          failure_reason: null,
        },
      });

      await tx.invoices.update({
        where: { id: payment.invoice_id },
        data: { status: invoice_status.PAID, paid_at: now },
      });

      const res = payment.invoices.reservations;
      if (res.status !== reservation_status.CONFIRMED) {
        await tx.reservations.update({
          where: { id: res.id },
          data: { status: reservation_status.CONFIRMED },
        });
        await tx.reservation_status_histories.create({
          data: {
            reservation_id: res.id,
            old_status: res.status,
            new_status: reservation_status.CONFIRMED,
            changed_by: actorId,
            reason: 'Pembayaran transfer manual diverifikasi oleh staf/admin.',
          },
        });
      }

      const receipt = await this.ensureReceiptTx(tx, paymentId);

      await tx.audit_logs.create({
        data: {
          user_id: actorId,
          action: 'VERIFY_MANUAL_PAYMENT',
          entity_type: 'payment',
          entity_id: paymentId,
          new_values: { status: payment_status.SUCCEEDED, receiptNumber: receipt?.receipt_number },
          result: 'SUCCESS',
        },
      });

      return { success: true, status: payment_status.SUCCEEDED, receipt };
    });
  }

  async getProofFile(proofId: string, userId: string, role: string) {
    const proof = await this.prisma.payment_proofs.findUnique({
      where: { id: proofId },
      include: {
        payments: {
          include: { invoices: { include: { reservations: { include: { student_profiles: true } } } } },
        },
      },
    });
    if (!proof) throw new NotFoundException('Bukti pembayaran tidak ditemukan.');
    if (role === user_role.USER && proof.payments.invoices.reservations.student_profiles.user_id !== userId) {
      throw new ForbiddenException('Anda tidak dapat mengakses bukti pembayaran ini.');
    }
    const content = await readFile(join(PROOF_ROOT, proof.file_path)).catch(() => {
      throw new NotFoundException('Berkas bukti pembayaran tidak ditemukan di penyimpanan.');
    });
    const ext = proof.file_path.split('.').pop();
    return {
      content,
      contentType: ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg',
    };
  }

  async getReceipt(paymentId: string, userId: string, role: string) {
    const payment = await this.prisma.payments.findUnique({
      where: { id: paymentId },
      include: {
        receipts: true,
        invoices: {
          include: {
            invoice_items: true,
            reservations: {
              include: {
                student_profiles: { include: { users: { select: { email: true, phone_number: true } } } },
                academic_periods: true,
                room_assignments: { include: { rooms: { include: { buildings: true } } } },
              },
            },
          },
        },
      },
    });
    if (!payment) throw new NotFoundException('Pembayaran tidak ditemukan.');
    if (role === user_role.USER && payment.invoices.reservations.student_profiles.user_id !== userId) {
      throw new ForbiddenException('Anda tidak dapat mengakses kwitansi ini.');
    }
    if (payment.status !== payment_status.SUCCEEDED) {
      throw new BadRequestException('Kwitansi hanya tersedia untuk pembayaran yang sudah lunas.');
    }

    const receipt = payment.receipts ?? (await this.ensureReceiptTx(this.prisma, payment.id));
    return { receipt, payment };
  }

  async requestRefund(paymentId: string, userId: string, role: string, dto: RequestRefundDto) {
    const payment = await this.prisma.payments.findUnique({
      where: { id: paymentId },
      include: {
        refunds: true,
        invoices: { include: { reservations: { include: { student_profiles: true } } } },
      },
    });
    if (!payment) throw new NotFoundException('Pembayaran tidak ditemukan.');
    if (role === user_role.USER && payment.invoices.reservations.student_profiles.user_id !== userId) {
      throw new ForbiddenException('Anda tidak berhak mengajukan refund untuk pembayaran ini.');
    }
    if (payment.status !== payment_status.SUCCEEDED) {
      throw new BadRequestException('Refund hanya dapat diajukan untuk pembayaran yang sudah berhasil.');
    }
    const activeRefund = payment.refunds.find(
      (r) => r.status === refund_status.REQUESTED || r.status === refund_status.PROCESSING || r.status === refund_status.SUCCEEDED,
    );
    if (activeRefund) {
      throw new ConflictException('Sudah ada pengajuan atau proses refund untuk pembayaran ini.');
    }

    const refundAmount = dto.amount ?? Number(payment.amount);
    if (refundAmount <= 0 || refundAmount > Number(payment.amount)) {
      throw new BadRequestException('Nominal refund tidak boleh melebihi jumlah pembayaran.');
    }

    return this.prisma.refunds.create({
      data: {
        payment_id: paymentId,
        amount: refundAmount,
        status: refund_status.REQUESTED,
        reason: dto.reason.trim(),
      },
    });
  }

  async listRefunds(userId: string, role: string) {
    const where =
      role === user_role.USER
        ? { payments: { invoices: { reservations: { student_profiles: { user_id: userId } } } } }
        : undefined;
    return this.prisma.refunds.findMany({
      where,
      orderBy: { requested_at: 'desc' },
      include: {
        payments: {
          include: {
            invoices: {
              include: {
                reservations: {
                  include: { student_profiles: { select: { full_name: true, nim: true } } },
                },
              },
            },
          },
        },
      },
    });
  }

  async processRefund(refundId: string, actorId: string, dto: ProcessRefundDto) {
    const refund = await this.prisma.refunds.findUnique({ where: { id: refundId } });
    if (!refund) throw new NotFoundException('Data refund tidak ditemukan.');
    if (refund.status === refund_status.SUCCEEDED || refund.status === refund_status.CANCELLED) {
      throw new BadRequestException('Status refund sudah final.');
    }

    const updated = await this.prisma.refunds.update({
      where: { id: refundId },
      data: {
        status: dto.status,
        ...(dto.providerReference !== undefined && { provider_reference: dto.providerReference.trim() }),
        ...(dto.status === refund_status.SUCCEEDED && { completed_at: new Date() }),
      },
    });

    await this.prisma.audit_logs.create({
      data: {
        user_id: actorId,
        action: 'PROCESS_REFUND',
        entity_type: 'refund',
        entity_id: refundId,
        new_values: { status: dto.status, amount: Number(refund.amount) },
        result: 'SUCCESS',
      },
    });

    return updated;
  }

  private async ensureReceiptTx(tx: any, paymentId: string) {
    if (!tx.receipts?.upsert) return null;
    const receiptNumber = `KWT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${paymentId.slice(0, 6).toUpperCase()}`;
    return tx.receipts.upsert({
      where: { payment_id: paymentId },
      create: {
        payment_id: paymentId,
        receipt_number: receiptNumber,
        file_path: `receipts/${receiptNumber}.json`,
      },
      update: {},
    });
  }
}
