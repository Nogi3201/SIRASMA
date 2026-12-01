import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { assignment_status, check_out_status, gender_policy, request_status, reservation_status, room_status, student_gender } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CheckoutDto, CheckoutReviewDto, HousingExtensionDto, ReviewOperationalRequestDto, RoomTransferDto } from './dto.js';

@Injectable()
export class OccupancyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}
  private include = { rooms: { include: { buildings: true } }, reservations: { include: { student_profiles: { select: { full_name: true, nim: true, user_id: true } } } }, check_ins: true, check_out_requests: { orderBy: { requested_at: 'desc' as const } } };
  async mine(userId: string) { const profile = await this.profile(userId); return this.prisma.room_assignments.findMany({ where: { reservations: { student_id: profile.id } }, orderBy: { assigned_at: 'desc' }, include: this.include }); }
  async list() { return this.prisma.room_assignments.findMany({ where: { status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] } }, orderBy: { assigned_at: 'desc' }, include: this.include }); }
  async checkIn(assignmentId: string, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const assignment = await tx.room_assignments.findUnique({
        where: { id: assignmentId },
        include: { reservations: true, rooms: true, check_ins: true },
      });
      if (!assignment) throw new NotFoundException('Alokasi kamar tidak ditemukan.');
      if (assignment.check_ins || assignment.status !== assignment_status.RESERVED) {
        throw new ConflictException('Mahasiswa sudah check-in atau alokasi tidak aktif.');
      }
      const checkInStatuses: reservation_status[] = [reservation_status.ALLOCATED, reservation_status.CONFIRMED];
      if (!checkInStatuses.includes(assignment.reservations.status)) {
        throw new BadRequestException('Reservasi belum dapat check-in.');
      }
      await tx.check_ins.create({ data: { assignment_id: assignmentId, recorded_by: actorId } });
      await tx.room_assignments.update({ where: { id: assignmentId }, data: { status: assignment_status.OCCUPIED } });
      const activeCount = await tx.room_assignments.count({
        where: {
          room_id: assignment.room_id,
          status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] },
        },
      });
      if (activeCount >= assignment.rooms.capacity) {
        await tx.rooms.update({ where: { id: assignment.room_id }, data: { status: room_status.OCCUPIED } });
      }
      await tx.audit_logs.create({
        data: {
          user_id: actorId,
          action: 'CHECK_IN',
          entity_type: 'room_assignment',
          entity_id: assignmentId,
          new_values: { roomId: assignment.room_id, activeCount, capacity: assignment.rooms.capacity },
          result: 'SUCCESS',
        },
      });
      return tx.room_assignments.findUnique({ where: { id: assignmentId }, include: this.include });
    });
  }
  async requestCheckout(assignmentId: string, userId: string, dto: CheckoutDto) { const assignment = await this.ownedAssignment(assignmentId, userId); if (assignment.status !== assignment_status.OCCUPIED || !assignment.check_ins) throw new BadRequestException('Check-out hanya dapat diajukan setelah check-in aktif.'); const closedStatuses: check_out_status[] = [check_out_status.REJECTED, check_out_status.CANCELLED, check_out_status.VALIDATED]; const active = assignment.check_out_requests.find((item) => !closedStatuses.includes(item.status)); if (active) throw new ConflictException('Masih ada permintaan check-out yang diproses.'); return this.prisma.check_out_requests.create({ data: { assignment_id: assignmentId, requested_by: userId, reason: dto.reason?.trim() } }); }
  async reviewCheckout(id: string, actorId: string, dto: CheckoutReviewDto) { return this.prisma.$transaction(async tx => { const request = await tx.check_out_requests.findUnique({ where: { id }, include: { room_assignments: { include: { rooms: true, reservations: true } } } }); if (!request) throw new NotFoundException('Permintaan check-out tidak ditemukan.'); const allowed: Record<check_out_status, check_out_status[]> = { REQUESTED: [check_out_status.APPROVED, check_out_status.REJECTED], APPROVED: [check_out_status.DEPARTED], DEPARTED: [check_out_status.VALIDATED], REJECTED: [], VALIDATED: [], CANCELLED: [] }; if (!allowed[request.status].includes(dto.status)) throw new BadRequestException(`Perubahan status check-out dari ${request.status} tidak diizinkan.`); if (dto.status === check_out_status.REJECTED && !dto.notes?.trim()) throw new BadRequestException('Catatan penolakan wajib diisi.'); const departure = dto.status === check_out_status.DEPARTED ? new Date() : undefined; const validated = dto.status === check_out_status.VALIDATED ? new Date() : undefined; const updated = await tx.check_out_requests.update({ where: { id }, data: { status: dto.status, ...(dto.status === check_out_status.APPROVED && { approved_by: actorId, approved_at: new Date() }), ...(departure && { actual_departure_at: departure }), ...(validated && { validated_by: actorId, validated_at: validated }), ...(dto.notes !== undefined && { reason: dto.notes.trim() }) } }); if (dto.status === check_out_status.VALIDATED) {
        await tx.room_assignments.update({ where: { id: request.assignment_id }, data: { status: assignment_status.ENDED } });
        const remainingCount = await tx.room_assignments.count({
          where: {
            room_id: request.room_assignments.room_id,
            status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] },
          },
        });
        const roomState =
          dto.roomStatus === room_status.MAINTENANCE
            ? room_status.MAINTENANCE
            : remainingCount < request.room_assignments.rooms.capacity
              ? room_status.AVAILABLE
              : room_status.OCCUPIED;
        await tx.rooms.update({ where: { id: request.room_assignments.room_id }, data: { status: roomState } });
        await tx.reservations.update({ where: { id: request.room_assignments.reservation_id }, data: { status: reservation_status.COMPLETED } });
        await tx.reservation_status_histories.create({ data: { reservation_id: request.room_assignments.reservation_id, old_status: request.room_assignments.reservations.status, new_status: reservation_status.COMPLETED, changed_by: actorId, reason: dto.notes?.trim() || 'Check-out tervalidasi.' } });
      } return updated; }); }
  private async profile(userId: string) { const profile = await this.prisma.student_profiles.findUnique({ where: { user_id: userId } }); if (!profile) throw new ForbiddenException('Profil mahasiswa tidak ditemukan.'); return profile; }
  private async ownedAssignment(id: string, userId: string) { const assignment = await this.prisma.room_assignments.findUnique({ where: { id }, include: this.include }); if (!assignment) throw new NotFoundException('Alokasi kamar tidak ditemukan.'); if (assignment.reservations.student_profiles.user_id !== userId) throw new ForbiddenException('Anda tidak dapat mengakses alokasi ini.'); return assignment; }

  // ===========================================================================
  // ROOM TRANSFER REQUESTS
  // ===========================================================================
  async myTransfers(userId: string) {
    const profile = await this.profile(userId);
    return this.prisma.room_transfer_requests.findMany({
      where: { reservations: { student_id: profile.id } },
      orderBy: { requested_at: 'desc' },
      include: {
        rooms: { include: { buildings: true } },
        reservations: { include: { room_assignments: { include: { rooms: { include: { buildings: true } } } } } },
      },
    });
  }

  async listTransfers() {
    return this.prisma.room_transfer_requests.findMany({
      orderBy: { requested_at: 'desc' },
      include: {
        rooms: { include: { buildings: true } },
        reservations: {
          include: {
            student_profiles: { select: { full_name: true, nim: true } },
            room_assignments: { include: { rooms: { include: { buildings: true } } } },
          },
        },
      },
    });
  }

  async requestTransfer(userId: string, dto: RoomTransferDto) {
    const profile = await this.profile(userId);
    const reservation = await this.prisma.reservations.findUnique({
      where: { id: dto.reservationId },
      include: { room_assignments: { where: { status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] } } } },
    });
    if (!reservation || reservation.student_id !== profile.id) {
      throw new NotFoundException('Reservasi tidak ditemukan.');
    }
    const currentAssignment = reservation.room_assignments[0];
    if (!currentAssignment) {
      throw new BadRequestException('Anda belum memiliki alokasi kamar aktif untuk dipindahkan.');
    }
    if (currentAssignment.room_id === dto.targetRoomId) {
      throw new BadRequestException('Kamar tujuan tidak boleh sama dengan kamar saat ini.');
    }

    const pending = await this.prisma.room_transfer_requests.findFirst({
      where: { reservation_id: dto.reservationId, status: request_status.PENDING },
    });
    if (pending) {
      throw new ConflictException('Masih ada permintaan pindah kamar yang sedang diproses.');
    }

    const targetRoom = await this.prisma.rooms.findUnique({
      where: { id: dto.targetRoomId },
      include: { buildings: true },
    });
    if (!targetRoom || !targetRoom.buildings.is_active || targetRoom.status !== room_status.AVAILABLE) {
      throw new BadRequestException('Kamar tujuan tidak tersedia.');
    }
    if (targetRoom.buildings.gender_policy === gender_policy.FEMALE_ONLY && profile.gender !== student_gender.FEMALE) {
      throw new ForbiddenException('Kamar tujuan berada di gedung khusus putri.');
    }
    if (targetRoom.buildings.gender_policy === gender_policy.MALE_ONLY && profile.gender !== student_gender.MALE) {
      throw new ForbiddenException('Kamar tujuan berada di gedung khusus putra.');
    }

    return this.prisma.room_transfer_requests.create({
      data: {
        reservation_id: dto.reservationId,
        target_room_id: dto.targetRoomId,
        reason: dto.reason.trim(),
      },
    });
  }

  async reviewTransfer(id: string, actorId: string, dto: ReviewOperationalRequestDto) {
    if (dto.status !== request_status.APPROVED && dto.status !== request_status.REJECTED) {
      throw new BadRequestException('Status review harus APPROVED atau REJECTED.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const req = await tx.room_transfer_requests.findUnique({
        where: { id },
        include: {
          rooms: { include: { buildings: true } },
          reservations: {
            include: {
              student_profiles: true,
              room_assignments: {
                where: { status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] } },
                include: { rooms: true },
              },
            },
          },
        },
      });
      if (!req) throw new NotFoundException('Permintaan pindah kamar tidak ditemukan.');
      if (req.status !== request_status.PENDING) {
        throw new BadRequestException('Permintaan pindah kamar sudah diproses sebelumnya.');
      }

      if (dto.status === request_status.APPROVED) {
        const currentAssignment = req.reservations.room_assignments[0];
        if (!currentAssignment) {
          throw new BadRequestException('Reservasi tidak lagi memiliki alokasi kamar aktif.');
        }

        await tx.$queryRaw`SELECT id FROM public.rooms WHERE id = ${req.target_room_id}::uuid FOR UPDATE`;

        const targetActive = await tx.room_assignments.count({
          where: {
            room_id: req.target_room_id,
            status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] },
          },
        });
        if (targetActive >= req.rooms.capacity) {
          throw new ConflictException('Kamar tujuan sudah penuh.');
        }

        // End old assignment & restore old room availability if needed
        await tx.room_assignments.update({
          where: { id: currentAssignment.id },
          data: { status: assignment_status.ENDED },
        });
        const oldRemaining = await tx.room_assignments.count({
          where: {
            room_id: currentAssignment.room_id,
            status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] },
          },
        });
        if (oldRemaining < currentAssignment.rooms.capacity && currentAssignment.rooms.status === room_status.OCCUPIED) {
          await tx.rooms.update({
            where: { id: currentAssignment.room_id },
            data: { status: room_status.AVAILABLE },
          });
        }

        // Create new assignment preserving RESERVED/OCCUPIED status
        const newAssignment = await tx.room_assignments.create({
          data: {
            reservation_id: req.reservation_id,
            room_id: req.target_room_id,
            start_date: currentAssignment.start_date,
            end_date: currentAssignment.end_date,
            status: currentAssignment.status,
            assigned_by: actorId,
          },
        });

        if (currentAssignment.status === assignment_status.OCCUPIED) {
          await tx.check_ins.create({
            data: { assignment_id: newAssignment.id, recorded_by: actorId },
          });
        }

        if (targetActive + 1 >= req.rooms.capacity) {
          await tx.rooms.update({
            where: { id: req.target_room_id },
            data: { status: room_status.OCCUPIED },
          });
        }
      }

      const updated = await tx.room_transfer_requests.update({
        where: { id },
        data: { status: dto.status, reviewed_by: actorId, reviewed_at: new Date() },
      });

      await tx.audit_logs.create({
        data: {
          user_id: actorId,
          action: 'REVIEW_ROOM_TRANSFER',
          entity_type: 'room_transfer_request',
          entity_id: id,
          new_values: { status: dto.status, targetRoomId: req.target_room_id },
          result: 'SUCCESS',
        },
      });

      return { updated, studentUserId: req.reservations.student_profiles.user_id, roomName: `${req.rooms.buildings.name} ${req.rooms.room_number}` };
    });

    await this.notifications.dispatch({
      userId: result.studentUserId,
      title: `Permintaan Pindah Kamar ${dto.status === request_status.APPROVED ? 'Disetujui' : 'Ditolak'}`,
      message:
        dto.status === request_status.APPROVED
          ? `Permintaan pindah kamar ke ${result.roomName} telah disetujui.`
          : `Permintaan pindah kamar ke ${result.roomName} ditolak oleh staf asrama.`,
      channel: 'IN_APP',
    });

    return result.updated;
  }

  // ===========================================================================
  // HOUSING EXTENSIONS
  // ===========================================================================
  async myExtensions(userId: string) {
    const profile = await this.profile(userId);
    return this.prisma.housing_extensions.findMany({
      where: { reservations: { student_id: profile.id } },
      orderBy: { requested_at: 'desc' },
      include: { reservations: { include: { academic_periods: true } } },
    });
  }

  async listExtensions() {
    return this.prisma.housing_extensions.findMany({
      orderBy: { requested_at: 'desc' },
      include: {
        reservations: {
          include: {
            student_profiles: { select: { full_name: true, nim: true } },
            academic_periods: true,
          },
        },
      },
    });
  }

  async requestExtension(userId: string, dto: HousingExtensionDto) {
    const profile = await this.profile(userId);
    const reservation = await this.prisma.reservations.findUnique({
      where: { id: dto.reservationId },
      include: { room_assignments: { where: { status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] } } } },
    });
    if (!reservation || reservation.student_id !== profile.id) {
      throw new NotFoundException('Reservasi tidak ditemukan.');
    }
    const assignment = reservation.room_assignments[0];
    if (!assignment) {
      throw new BadRequestException('Reservasi belum memiliki hunian aktif.');
    }
    const requestedEnd = new Date(dto.requestedEnd);
    if (Number.isNaN(requestedEnd.getTime()) || requestedEnd <= assignment.end_date) {
      throw new BadRequestException('Tanggal akhir perpanjangan harus setelah tanggal berakhir saat ini.');
    }

    const pending = await this.prisma.housing_extensions.findFirst({
      where: { reservation_id: dto.reservationId, status: request_status.PENDING },
    });
    if (pending) {
      throw new ConflictException('Masih ada pengajuan perpanjangan hunian yang sedang diproses.');
    }

    return this.prisma.housing_extensions.create({
      data: {
        reservation_id: dto.reservationId,
        requested_start: assignment.end_date,
        requested_end: requestedEnd,
        reason: dto.reason.trim(),
      },
    });
  }

  async reviewExtension(id: string, actorId: string, dto: ReviewOperationalRequestDto) {
    if (dto.status !== request_status.APPROVED && dto.status !== request_status.REJECTED) {
      throw new BadRequestException('Status review harus APPROVED atau REJECTED.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const ext = await tx.housing_extensions.findUnique({
        where: { id },
        include: {
          reservations: {
            include: {
              student_profiles: true,
              room_assignments: { where: { status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] } } },
            },
          },
        },
      });
      if (!ext) throw new NotFoundException('Pengajuan perpanjangan tidak ditemukan.');
      if (ext.status !== request_status.PENDING) {
        throw new BadRequestException('Pengajuan perpanjangan sudah diproses sebelumnya.');
      }

      if (dto.status === request_status.APPROVED) {
        const active = ext.reservations.room_assignments[0];
        if (active) {
          await tx.room_assignments.update({
            where: { id: active.id },
            data: { end_date: ext.requested_end },
          });
        }
      }

      const updated = await tx.housing_extensions.update({
        where: { id },
        data: {
          status: dto.status,
          reviewed_by: actorId,
          reviewed_at: new Date(),
          ...(dto.status === request_status.APPROVED && {
            approved_start: ext.requested_start,
            approved_end: ext.requested_end,
          }),
        },
      });

      await tx.audit_logs.create({
        data: {
          user_id: actorId,
          action: 'REVIEW_HOUSING_EXTENSION',
          entity_type: 'housing_extension',
          entity_id: id,
          new_values: { status: dto.status, requestedEnd: ext.requested_end },
          result: 'SUCCESS',
        },
      });

      return { updated, studentUserId: ext.reservations.student_profiles.user_id };
    });

    await this.notifications.dispatch({
      userId: result.studentUserId,
      title: `Perpanjangan Hunian ${dto.status === request_status.APPROVED ? 'Disetujui' : 'Ditolak'}`,
      message:
        dto.status === request_status.APPROVED
          ? 'Pengajuan perpanjangan masa hunian asrama Anda telah disetujui.'
          : 'Pengajuan perpanjangan masa hunian asrama Anda ditolak.',
      channel: 'IN_APP',
    });

    return result.updated;
  }

  // ===========================================================================
  // RESIDENT HISTORY
  // ===========================================================================
  async historyMine(userId: string) {
    const profile = await this.profile(userId);
    return this.prisma.room_assignments.findMany({
      where: { reservations: { student_id: profile.id } },
      orderBy: { assigned_at: 'desc' },
      include: this.include,
    });
  }

  async historyAll() {
    return this.prisma.room_assignments.findMany({
      orderBy: { assigned_at: 'desc' },
      take: 200,
      include: this.include,
    });
  }
}
