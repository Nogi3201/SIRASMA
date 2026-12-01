import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { attempt_status, notification_status } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

export interface DispatchNotificationInput {
  userId: string;
  title: string;
  message: string;
  channel?: 'IN_APP' | 'EMAIL' | 'WHATSAPP';
  metadata?: Record<string, any>;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async dispatch(input: DispatchNotificationInput) {
    const channel = input.channel ?? 'IN_APP';
    const user = await this.prisma.users.findUnique({
      where: { id: input.userId },
      select: { id: true, email: true, phone_number: true },
    });
    if (!user) return null;

    const notification = await this.prisma.notifications.create({
      data: {
        user_id: input.userId,
        channel,
        title: input.title,
        message: input.message,
        status: channel === 'IN_APP' ? notification_status.SENT : notification_status.QUEUED,
        sent_at: channel === 'IN_APP' ? new Date() : null,
        metadata: input.metadata ?? undefined,
      },
    });

    if (channel === 'WHATSAPP') {
      await this.trySendWhatsApp(notification.id, user.phone_number, input.message);
    } else if (channel === 'EMAIL') {
      await this.trySendEmail(notification.id, user.email, input.title, input.message);
    }

    return notification;
  }

  private async trySendWhatsApp(notificationId: string, phone: string | null, message: string) {
    const apiUrl = (process.env.WHATSAPP_API_URL || '').trim();
    const apiToken = (process.env.WHATSAPP_API_TOKEN || '').trim();

    if (!apiUrl || !apiToken) {
      await this.recordAttempt(
        notificationId,
        1,
        attempt_status.FAILED,
        null,
        'WHATSAPP_API_URL atau WHATSAPP_API_TOKEN belum dikonfigurasi.',
        notification_status.QUEUED,
      );
      return;
    }
    if (!phone) {
      await this.recordAttempt(
        notificationId,
        1,
        attempt_status.FAILED,
        null,
        'Nomor WhatsApp pengguna belum tersedia.',
        notification_status.FAILED,
      );
      return;
    }

    try {
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiToken}`,
        },
        body: JSON.stringify({ to: phone, message }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data: any = await res.json().catch(() => ({}));
      await this.recordAttempt(
        notificationId,
        1,
        attempt_status.SUCCESS,
        data?.id ?? data?.messageId ?? null,
        null,
        notification_status.SENT,
      );
    } catch (err: any) {
      this.logger.warn(`[WhatsApp] Delivery failed for ${notificationId}: ${err?.message}`);
      await this.recordAttempt(
        notificationId,
        1,
        attempt_status.FAILED,
        null,
        err?.message || 'Gagal mengirim WhatsApp.',
        notification_status.FAILED,
      );
    }
  }

  private async trySendEmail(notificationId: string, email: string, subject: string, content: string) {
    const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
    const apiKey = (process.env.EMAIL_API_KEY || '').trim();

    if (!webhookUrl || !apiKey) {
      await this.recordAttempt(
        notificationId,
        1,
        attempt_status.FAILED,
        null,
        'EMAIL_WEBHOOK_URL / EMAIL_API_KEY (SMTP/Provider) belum dikonfigurasi.',
        notification_status.QUEUED,
      );
      return;
    }

    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ to: email, subject, text: content }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data: any = await res.json().catch(() => ({}));
      await this.recordAttempt(
        notificationId,
        1,
        attempt_status.SUCCESS,
        data?.id ?? null,
        null,
        notification_status.SENT,
      );
    } catch (err: any) {
      this.logger.warn(`[Email] Delivery failed for ${notificationId}: ${err?.message}`);
      await this.recordAttempt(
        notificationId,
        1,
        attempt_status.FAILED,
        null,
        err?.message || 'Gagal mengirim email.',
        notification_status.FAILED,
      );
    }
  }

  private async recordAttempt(
    notificationId: string,
    attemptNumber: number,
    status: attempt_status,
    providerMessageId: string | null,
    errorMessage: string | null,
    nextNotificationStatus: notification_status,
  ) {
    await this.prisma.notification_attempts.create({
      data: {
        notification_id: notificationId,
        attempt_number: attemptNumber,
        status,
        provider_message_id: providerMessageId,
        error_message: errorMessage,
      },
    });
    await this.prisma.notifications.update({
      where: { id: notificationId },
      data: {
        status: nextNotificationStatus,
        ...(nextNotificationStatus === notification_status.SENT && { sent_at: new Date() }),
      },
    });
  }

  async mine(userId: string) {
    const [items, unreadCount] = await Promise.all([
      this.prisma.notifications.findMany({
        where: { user_id: userId },
        orderBy: { created_at: 'desc' },
        take: 50,
        include: { notification_attempts: true },
      }),
      this.prisma.notifications.count({
        where: { user_id: userId, is_read: false },
      }),
    ]);
    return { items, unreadCount };
  }

  async markRead(id: string, userId: string) {
    const item = await this.prisma.notifications.findFirst({ where: { id, user_id: userId } });
    if (!item) throw new NotFoundException('Notifikasi tidak ditemukan.');
    return this.prisma.notifications.update({
      where: { id },
      data: { is_read: true, read_at: new Date() },
    });
  }

  async markAllRead(userId: string) {
    await this.prisma.notifications.updateMany({
      where: { user_id: userId, is_read: false },
      data: { is_read: true, read_at: new Date() },
    });
    return { success: true };
  }

  async listAll() {
    return this.prisma.notifications.findMany({
      orderBy: { created_at: 'desc' },
      take: 100,
      include: {
        users: { select: { email: true, role: true, phone_number: true } },
        notification_attempts: { orderBy: { attempted_at: 'desc' } },
      },
    });
  }
}
