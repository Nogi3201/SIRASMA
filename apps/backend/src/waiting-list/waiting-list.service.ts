import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  assignment_status,
  gender_policy,
  offer_status,
  reservation_status,
  room_status,
  student_gender,
  waiting_entry_status,
  waiting_queue_type,
} from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JoinWaitingListDto, OfferRoomDto, RespondOfferDto } from './dto.js';

const OFFER_TTL_MS = 72 * 60 * 60 * 1000; // 72 jam

@Injectable()
export class WaitingListService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private readonly entryInclude = {
    waiting_lists: { include: { buildings: true, academic_periods: true } },
    reservations: {
      include: {
        student_profiles: { select: { id: true, nim: true, full_name: true, gender: true, user_id: true } },
      },
    },
    waiting_list_offers: {
      orderBy: { offered_at: 'desc' as const },
      include: { rooms: { include: { buildings: true } } },
    },
  };

  async mine(userId: string) {
    await this.expireOverdueOffers();
    const profile = await this.requireProfile(userId);
    const entries = await this.prisma.waiting_list_entries.findMany({
      where: { reservations: { student_id: profile.id } },
      orderBy: { registered_at: 'desc' },
      include: this.entryInclude,
    });
    return entries.map((e) => ({ ...e, queue_number: Number(e.queue_number) }));
  }

  async listAll() {
    await this.expireOverdueOffers();
    const entries = await this.prisma.waiting_list_entries.findMany({
      orderBy: [{ status: 'asc' }, { queue_number: 'asc' }],
      include: this.entryInclude,
    });
    return entries.map((e) => ({ ...e, queue_number: Number(e.queue_number) }));
  }

  async join(userId: string, dto: JoinWaitingListDto) {
    const profile = await this.requireProfile(userId);
    const now = new Date();
    const period = await this.prisma.academic_periods.findFirst({
      where: { is_active: true, registration_open_at: { lte: now }, registration_close_at: { gte: now } },
    });
    if (!period) throw new BadRequestException('Tidak ada periode pendaftaran aktif saat ini.');

    if (dto.buildingId) {
      const building = await this.prisma.buildings.findUnique({ where: { id: dto.buildingId } });
      if (!building || !building.is_active) throw new NotFoundException('Gedung tidak ditemukan.');
      this.validateGender(profile.gender, building.gender_policy);
    }

    const queueType = dto.queueType ?? waiting_queue_type.INDIVIDUAL;

    return this.prisma.$transaction(async (tx) => {
      const existingActiveRes = await tx.reservations.findFirst({
        where: {
          student_id: profile.id,
          academic_period_id: period.id,
          status: { notIn: [reservation_status.CANCELLED, reservation_status.EXPIRED, reservation_status.COMPLETED] },
        },
      });
      if (existingActiveRes) {
        throw new ConflictException('Anda sudah memiliki pengajuan reservasi atau antrean waiting list aktif pada periode ini.');
      }

      const existingEntry = await tx.waiting_list_entries.findFirst({
        where: {
          reservations: { student_id: profile.id, academic_period_id: period.id },
          status: { in: [waiting_entry_status.WAITING, waiting_entry_status.ON_HOLD, waiting_entry_status.OFFERED] },
        },
      });
      if (existingEntry) {
        throw new ConflictException('Anda sudah terdaftar dalam antrean waiting list.');
      }

      let wl = await tx.waiting_lists.findFirst({
        where: {
          queue_type: queueType,
          academic_period_id: period.id,
          building_id: dto.buildingId ?? null,
        },
      });
      if (!wl) {
        wl = await tx.waiting_lists.create({
          data: {
            queue_type: queueType,
            academic_period_id: period.id,
            building_id: dto.buildingId ?? null,
          },
        });
      }

      const reservation = await tx.reservations.create({
        data: {
          student_id: profile.id,
          academic_period_id: period.id,
          status: reservation_status.WAITING_LIST,
          submitted_at: now,
        },
      });

      const lastEntry = await tx.waiting_list_entries.findFirst({
        where: { waiting_list_id: wl.id },
        orderBy: { queue_number: 'desc' },
      });
      const nextQueue = (lastEntry?.queue_number ?? 0n) + 1n;

      const entry = await tx.waiting_list_entries.create({
        data: {
          waiting_list_id: wl.id,
          reservation_id: reservation.id,
          queue_number: nextQueue,
          status: waiting_entry_status.WAITING,
        },
        include: this.entryInclude,
      });

      await tx.reservation_status_histories.create({
        data: {
          reservation_id: reservation.id,
          new_status: reservation_status.WAITING_LIST,
          changed_by: userId,
          reason: `Terdaftar di waiting list nomor antrean #${nextQueue}.`,
        },
      });

      return { ...entry, queue_number: Number(entry.queue_number) };
    });
  }

  async offerRoom(entryId: string, actorId: string, dto: OfferRoomDto) {
    await this.expireOverdueOffers();

    const offer = await this.prisma.$transaction(async (tx) => {
      const entry = await tx.waiting_list_entries.findUnique({
        where: { id: entryId },
        include: {
          waiting_lists: true,
          reservations: { include: { student_profiles: true } },
          waiting_list_offers: { where: { status: offer_status.PENDING } },
        },
      });
      if (!entry || !entry.reservations) throw new NotFoundException('Entri waiting list tidak ditemukan.');
      if (entry.status !== waiting_entry_status.WAITING) {
        throw new BadRequestException(`Entri berstatus ${entry.status}, tidak dapat diberi penawaran baru.`);
      }
      if (entry.waiting_list_offers.length > 0) {
        throw new ConflictException('Entri ini masih memiliki penawaran kamar aktif yang menunggu respons.');
      }

      await tx.$queryRaw`SELECT id FROM public.rooms WHERE id = ${dto.roomId}::uuid FOR UPDATE`;

      const room = await tx.rooms.findUnique({
        where: { id: dto.roomId },
        include: { buildings: true },
      });
      if (!room || !room.buildings.is_active || room.status !== room_status.AVAILABLE) {
        throw new BadRequestException('Kamar tidak tersedia untuk ditawarkan.');
      }

      this.validateGender(entry.reservations.student_profiles.gender, room.buildings.gender_policy);

      const [activeAssignments, pendingOffersOnRoom] = await Promise.all([
        tx.room_assignments.count({
          where: { room_id: room.id, status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] } },
        }),
        tx.waiting_list_offers.count({
          where: { room_id: room.id, status: offer_status.PENDING, deadline_at: { gt: new Date() } },
        }),
      ]);

      if (activeAssignments + pendingOffersOnRoom >= room.capacity) {
        throw new ConflictException('Slot kamar sudah penuh atau sedang ditawarkan ke antrean lain.');
      }

      const deadlineAt = new Date(Date.now() + OFFER_TTL_MS);
      const created = await tx.waiting_list_offers.create({
        data: {
          entry_id: entryId,
          room_id: room.id,
          status: offer_status.PENDING,
          deadline_at: deadlineAt,
        },
        include: { rooms: { include: { buildings: true } } },
      });

      await tx.waiting_list_entries.update({
        where: { id: entryId },
        data: { status: waiting_entry_status.OFFERED },
      });

      await tx.audit_logs.create({
        data: {
          user_id: actorId,
          action: 'WAITING_LIST_OFFER',
          entity_type: 'waiting_list_offer',
          entity_id: created.id,
          new_values: { entryId, roomId: room.id, deadlineAt },
          result: 'SUCCESS',
        },
      });

      return { offer: created, studentUserId: entry.reservations.student_profiles.user_id };
    });

    await this.notifications.dispatch({
      userId: offer.studentUserId,
      title: 'Penawaran Kamar Asrama (Batas 72 Jam)',
      message: `Anda mendapat penawaran ${offer.offer.rooms.buildings.name} Kamar ${offer.offer.rooms.room_number}. Harap konfirmasi sebelum ${offer.offer.deadline_at.toLocaleString('id-ID')}.`,
      channel: 'IN_APP',
      metadata: { offerId: offer.offer.id, deadlineAt: offer.offer.deadline_at },
    });

    return offer.offer;
  }

  async respondOffer(offerId: string, userId: string, dto: RespondOfferDto) {
    const profile = await this.requireProfile(userId);
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const offer = await tx.waiting_list_offers.findUnique({
        where: { id: offerId },
        include: {
          waiting_list_entries: {
            include: {
              waiting_lists: { include: { academic_periods: true } },
              reservations: true,
            },
          },
          rooms: { include: { buildings: true } },
        },
      });
      if (!offer || !offer.waiting_list_entries.reservations) {
        throw new NotFoundException('Penawaran kamar tidak ditemukan.');
      }
      if (offer.waiting_list_entries.reservations.student_id !== profile.id) {
        throw new ForbiddenException('Anda tidak berhak merespons penawaran ini.');
      }
      if (offer.status !== offer_status.PENDING) {
        throw new BadRequestException('Penawaran ini sudah diproses atau kedaluwarsa.');
      }
      if (offer.deadline_at < now) {
        await tx.waiting_list_offers.update({ where: { id: offerId }, data: { status: offer_status.EXPIRED } });
        await tx.waiting_list_entries.update({
          where: { id: offer.entry_id },
          data: { status: waiting_entry_status.WAITING },
        });
        throw new BadRequestException('Batas waktu penawaran 72 jam telah berakhir.');
      }

      if (dto.action === 'REJECT') {
        await tx.waiting_list_offers.update({
          where: { id: offerId },
          data: { status: offer_status.REJECTED, responded_at: now },
        });
        await tx.waiting_list_entries.update({
          where: { id: offer.entry_id },
          data: { status: waiting_entry_status.REMOVED },
        });
        await tx.reservations.update({
          where: { id: offer.waiting_list_entries.reservation_id! },
          data: {
            status: reservation_status.CANCELLED,
            cancelled_at: now,
            cancellation_reason: 'Mahasiswa menolak penawaran kamar dari waiting list.',
          },
        });
        return { success: true, status: offer_status.REJECTED };
      }

      // ACCEPT
      await tx.$queryRaw`SELECT id FROM public.rooms WHERE id = ${offer.room_id}::uuid FOR UPDATE`;

      const activeAssignments = await tx.room_assignments.count({
        where: {
          room_id: offer.room_id,
          status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] },
        },
      });
      if (activeAssignments >= offer.rooms.capacity) {
        throw new ConflictException('Kamar sudah terisi penuh sebelum Anda mengonfirmasi.');
      }

      const period = offer.waiting_list_entries.waiting_lists.academic_periods;
      const reservationId = offer.waiting_list_entries.reservation_id!;

      await tx.room_assignments.create({
        data: {
          reservation_id: reservationId,
          room_id: offer.room_id,
          start_date: period.start_date,
          end_date: period.end_date,
          status: assignment_status.RESERVED,
        },
      });

      if (activeAssignments + 1 >= offer.rooms.capacity) {
        await tx.rooms.update({
          where: { id: offer.room_id },
          data: { status: room_status.OCCUPIED },
        });
      }

      await tx.reservations.update({
        where: { id: reservationId },
        data: { status: reservation_status.ALLOCATED },
      });

      await tx.reservation_status_histories.create({
        data: {
          reservation_id: reservationId,
          old_status: reservation_status.WAITING_LIST,
          new_status: reservation_status.ALLOCATED,
          changed_by: userId,
          reason: `Penawaran kamar ${offer.rooms.buildings.name} ${offer.rooms.room_number} diterima oleh mahasiswa.`,
        },
      });

      await tx.waiting_list_offers.update({
        where: { id: offerId },
        data: { status: offer_status.ACCEPTED, responded_at: now },
      });

      await tx.waiting_list_entries.update({
        where: { id: offer.entry_id },
        data: { status: waiting_entry_status.FULFILLED },
      });

      return { success: true, status: offer_status.ACCEPTED };
    });
  }

  async expireOverdueOffers() {
    const now = new Date();
    const expired = await this.prisma.waiting_list_offers.findMany({
      where: { status: offer_status.PENDING, deadline_at: { lt: now } },
    });
    if (!expired.length) return { expiredCount: 0 };

    await this.prisma.$transaction(async (tx) => {
      for (const o of expired) {
        await tx.waiting_list_offers.update({
          where: { id: o.id },
          data: { status: offer_status.EXPIRED },
        });
        await tx.waiting_list_entries.updateMany({
          where: { id: o.entry_id, status: waiting_entry_status.OFFERED },
          data: { status: waiting_entry_status.WAITING },
        });
      }
    });

    return { expiredCount: expired.length };
  }

  private async requireProfile(userId: string) {
    const profile = await this.prisma.student_profiles.findUnique({ where: { user_id: userId } });
    if (!profile) throw new ForbiddenException('Profil mahasiswa tidak ditemukan.');
    return profile;
  }

  private validateGender(gender: student_gender | null, policy: gender_policy) {
    if (policy === gender_policy.FEMALE_ONLY) {
      if (!gender) throw new BadRequestException('Lengkapi jenis kelamin pada profil terlebih dahulu.');
      if (gender !== student_gender.FEMALE) throw new ForbiddenException('Gedung ini khusus untuk mahasiswi (putri).');
    } else if (policy === gender_policy.MALE_ONLY) {
      if (!gender) throw new BadRequestException('Lengkapi jenis kelamin pada profil terlebih dahulu.');
      if (gender !== student_gender.MALE) throw new ForbiddenException('Gedung ini khusus untuk mahasiswa (putra).');
    }
  }
}
