import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  assignment_status,
  gender_policy,
  rate_billing_cycle,
  reservation_status,
  room_status,
  student_gender,
  user_role,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateReservationDto, UpdateReservationStatusDto } from './dto.js';

const terminal = new Set<reservation_status>([
  reservation_status.CANCELLED,
  reservation_status.EXPIRED,
  reservation_status.COMPLETED,
]);

const transitions: Partial<Record<reservation_status, reservation_status[]>> = {
  [reservation_status.DRAFT]: [reservation_status.SUBMITTED, reservation_status.CANCELLED],
  [reservation_status.SUBMITTED]: [
    reservation_status.PENDING_ACADEMIC_VERIFICATION,
    reservation_status.PENDING_DOCUMENTS,
    reservation_status.PENDING_PAYMENT,
    reservation_status.WAITING_LIST,
    reservation_status.ALLOCATED,
    reservation_status.CANCELLED,
  ],
  [reservation_status.PENDING_ACADEMIC_VERIFICATION]: [
    reservation_status.PENDING_DOCUMENTS,
    reservation_status.PENDING_PAYMENT,
    reservation_status.WAITING_LIST,
    reservation_status.ALLOCATED,
    reservation_status.CANCELLED,
  ],
  [reservation_status.PENDING_DOCUMENTS]: [
    reservation_status.PENDING_PAYMENT,
    reservation_status.ALLOCATED,
    reservation_status.CANCELLED,
  ],
  [reservation_status.PENDING_PAYMENT]: [
    reservation_status.ALLOCATED,
    reservation_status.CONFIRMED,
    reservation_status.CANCELLED,
  ],
  [reservation_status.WAITING_LIST]: [
    reservation_status.PENDING_PAYMENT,
    reservation_status.ALLOCATED,
    reservation_status.CANCELLED,
  ],
  [reservation_status.ALLOCATED]: [reservation_status.CONFIRMED, reservation_status.CANCELLED],
  [reservation_status.CONFIRMED]: [reservation_status.COMPLETED, reservation_status.CANCELLED],
};

@Injectable()
export class ReservationsService {
  constructor(private readonly prisma: PrismaService) {}

  private readonly include = {
    student_profiles: { select: { full_name: true, nim: true, user_id: true, gender: true } },
    academic_periods: { select: { name: true, start_date: true, end_date: true } },
    room_assignments: { include: { rooms: { include: { buildings: true, room_rates: { where: { effective_until: null } } } } } },
    reservation_status_histories: { orderBy: { created_at: 'asc' as const }, include: { users: { select: { role: true } } } },
    invoices: { include: { invoice_items: true, payments: { orderBy: { created_at: 'desc' as const } } } },
  };

  async mine(userId: string) {
    const profile = await this.profile(userId);
    return this.prisma.reservations.findMany({
      where: { student_id: profile.id },
      orderBy: { created_at: 'desc' },
      include: this.include,
    });
  }

  async list() {
    return this.prisma.reservations.findMany({ orderBy: { created_at: 'desc' }, include: this.include });
  }

  async one(id: string, userId: string, role: string) {
    const reservation = await this.prisma.reservations.findUnique({ where: { id }, include: this.include });
    if (!reservation) throw new NotFoundException('Reservasi tidak ditemukan.');
    if (role === user_role.USER && reservation.student_profiles.user_id !== userId) {
      throw new ForbiddenException('Anda tidak dapat melihat reservasi ini.');
    }
    return reservation;
  }

  async create(userId: string, dto: CreateReservationDto) {
    const now = new Date();
    const profile = await this.profile(userId);
    const period = await this.prisma.academic_periods.findFirst({
      where: { is_active: true, registration_open_at: { lte: now }, registration_close_at: { gte: now } },
    });
    if (!period) throw new BadRequestException('Tidak ada periode pendaftaran aktif saat ini.');

    return this.prisma.$transaction(async (tx) => {
      const duplicate = await tx.reservations.findFirst({
        where: {
          student_id: profile.id,
          academic_period_id: period.id,
          status: { notIn: [reservation_status.CANCELLED, reservation_status.EXPIRED, reservation_status.COMPLETED] },
        },
      });
      if (duplicate) throw new ConflictException('Anda sudah memiliki pengajuan aktif pada periode ini.');

      // Lock room row to prevent concurrent overbooking
      const lockedRooms = await tx.$queryRaw<Array<{ id: string; status: room_status; capacity: number }>>`
        SELECT id, status, capacity FROM public.rooms WHERE id = ${dto.roomId}::uuid FOR UPDATE
      `;
      if (!lockedRooms.length) throw new BadRequestException('Kamar tidak tersedia untuk dipesan.');

      const room = await tx.rooms.findUnique({
        where: { id: dto.roomId },
        include: {
          buildings: true,
          room_rates: { where: { effective_until: null }, orderBy: { effective_from: 'desc' } },
        },
      });
      if (!room || !room.buildings.is_active || room.status !== room_status.AVAILABLE) {
        throw new BadRequestException('Kamar tidak tersedia untuk dipesan.');
      }

      // Gender policy check
      if (room.buildings.gender_policy === gender_policy.FEMALE_ONLY) {
        if (!profile.gender) {
          throw new BadRequestException('Lengkapi jenis kelamin pada profil mahasiswa sebelum memilih asrama khusus putri.');
        }
        if (profile.gender !== student_gender.FEMALE) {
          throw new ForbiddenException('Gedung ini khusus untuk mahasiswi (putri).');
        }
      } else if (room.buildings.gender_policy === gender_policy.MALE_ONLY) {
        if (!profile.gender) {
          throw new BadRequestException('Lengkapi jenis kelamin pada profil mahasiswa sebelum memilih asrama khusus putra.');
        }
        if (profile.gender !== student_gender.MALE) {
          throw new ForbiddenException('Gedung ini khusus untuk mahasiswa (putra).');
        }
      }

      // Determine rate & occupancy type
      if (!room.room_rates.length) {
        throw new BadRequestException('Tarif kamar belum dikonfigurasi oleh admin.');
      }
      let selectedRate = room.room_rates[0];
      if (dto.occupancyType) {
        const matched = room.room_rates.find((r) => r.occupancy_type === dto.occupancyType);
        if (!matched) {
          throw new BadRequestException(`Tipe hunian ${dto.occupancyType} tidak tersedia untuk kamar ini.`);
        }
        selectedRate = matched;
      } else if (room.room_rates.length > 1) {
        throw new BadRequestException('Pilih jenis hunian / tarif kamar yang tersedia (misal SHARED_2 atau SINGLE_1).');
      }

      let startDate = period.start_date;
      let endDate = period.end_date;
      let durationNights: number | null = null;
      let checkInDate: Date | null = null;
      let checkOutDate: Date | null = null;

      if (selectedRate.billing_cycle === rate_billing_cycle.PER_NIGHT) {
        if (!dto.checkInDate || !dto.checkOutDate) {
          throw new BadRequestException('Tanggal check-in dan check-out wajib diisi untuk pemesanan Deluxe Room per malam.');
        }
        checkInDate = new Date(dto.checkInDate);
        checkOutDate = new Date(dto.checkOutDate);
        if (Number.isNaN(checkInDate.getTime()) || Number.isNaN(checkOutDate.getTime()) || checkOutDate <= checkInDate) {
          throw new BadRequestException('Tanggal check-out harus setelah tanggal check-in.');
        }
        durationNights = Math.ceil((checkOutDate.getTime() - checkInDate.getTime()) / (1000 * 60 * 60 * 24));
        if (durationNights < 1 || durationNights > 30) {
          throw new BadRequestException('Durasi menginap Deluxe Room harus antara 1 hingga 30 malam.');
        }
        startDate = checkInDate;
        endDate = checkOutDate;
      }

      const activeAssignments = await tx.room_assignments.count({
        where: {
          room_id: room.id,
          status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] },
          start_date: { lt: endDate },
          end_date: { gt: startDate },
        },
      });
      if (activeAssignments >= room.capacity) {
        throw new ConflictException('Kapasitas kamar telah penuh pada periode yang dipilih.');
      }

      const reservation = await tx.reservations.create({
        data: {
          student_id: profile.id,
          academic_period_id: period.id,
          status: reservation_status.SUBMITTED,
          occupancy_type: selectedRate.occupancy_type,
          duration_nights: durationNights,
          check_in_date: checkInDate,
          check_out_date: checkOutDate,
          submitted_at: now,
        },
      });

      await tx.room_assignments.create({
        data: {
          reservation_id: reservation.id,
          room_id: room.id,
          start_date: startDate,
          end_date: endDate,
          status: assignment_status.RESERVED,
        },
      });

      if (selectedRate.billing_cycle !== rate_billing_cycle.PER_NIGHT && activeAssignments + 1 >= room.capacity) {
        await tx.rooms.update({
          where: { id: room.id },
          data: { status: room_status.OCCUPIED },
        });
      }

      await tx.reservation_status_histories.create({
        data: {
          reservation_id: reservation.id,
          new_status: reservation_status.SUBMITTED,
          changed_by: userId,
          reason: 'Pengajuan dibuat oleh mahasiswa.',
        },
      });

      await tx.audit_logs.create({
        data: {
          user_id: userId,
          action: 'CREATE',
          entity_type: 'reservation',
          entity_id: reservation.id,
          new_values: {
            status: reservation_status.SUBMITTED,
            roomId: room.id,
            occupancyType: selectedRate.occupancy_type,
            durationNights,
          },
          result: 'SUCCESS',
        },
      });

      return this.oneFromTx(tx, reservation.id);
    });
  }

  async changeStatus(id: string, userId: string, dto: UpdateReservationStatusDto) {
    return this.prisma.$transaction(async (tx) => {
      const reservation = await tx.reservations.findUnique({
        where: { id },
        include: { room_assignments: { include: { rooms: true } } },
      });
      if (!reservation) throw new NotFoundException('Reservasi tidak ditemukan.');
      if (!(transitions[reservation.status] ?? []).includes(dto.status)) {
        throw new BadRequestException(`Perubahan dari ${reservation.status} ke ${dto.status} tidak diizinkan.`);
      }
      if (dto.status === reservation_status.CANCELLED && !dto.reason?.trim()) {
        throw new BadRequestException('Alasan penolakan atau pembatalan wajib diisi.');
      }

      await tx.reservations.update({
        where: { id },
        data: {
          status: dto.status,
          ...(dto.status === reservation_status.CANCELLED && {
            cancelled_at: new Date(),
            cancellation_reason: dto.reason?.trim() ?? null,
          }),
        },
      });

      if (dto.status === reservation_status.CANCELLED) {
        await tx.room_assignments.updateMany({
          where: { reservation_id: id, status: assignment_status.RESERVED },
          data: { status: assignment_status.CANCELLED },
        });

        for (const ra of reservation.room_assignments) {
          if (ra.rooms.status === room_status.OCCUPIED) {
            const remaining = await tx.room_assignments.count({
              where: {
                room_id: ra.room_id,
                status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] },
              },
            });
            if (remaining < ra.rooms.capacity) {
              await tx.rooms.update({
                where: { id: ra.room_id },
                data: { status: room_status.AVAILABLE },
              });
            }
          }
        }
      }

      await tx.reservation_status_histories.create({
        data: {
          reservation_id: id,
          old_status: reservation.status,
          new_status: dto.status,
          changed_by: userId,
          reason: dto.reason?.trim(),
        },
      });

      await tx.audit_logs.create({
        data: {
          user_id: userId,
          action: 'UPDATE_STATUS',
          entity_type: 'reservation',
          entity_id: id,
          old_values: { status: reservation.status },
          new_values: { status: dto.status, reason: dto.reason?.trim() },
          result: 'SUCCESS',
        },
      });

      return this.oneFromTx(tx, id);
    });
  }

  async cancelMine(id: string, userId: string, reason?: string) {
    const item = await this.one(id, userId, user_role.USER);
    if (terminal.has(item.status)) {
      throw new BadRequestException('Reservasi ini tidak dapat dibatalkan.');
    }
    return this.changeStatus(id, userId, { status: reservation_status.CANCELLED, reason });
  }

  private async profile(userId: string) {
    const profile = await this.prisma.student_profiles.findUnique({ where: { user_id: userId } });
    if (!profile) throw new ForbiddenException('Profil mahasiswa tidak ditemukan.');
    return profile;
  }

  private oneFromTx(tx: any, id: string) {
    return tx.reservations.findUnique({ where: { id }, include: this.include });
  }
}
