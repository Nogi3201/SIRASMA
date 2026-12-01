import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  assignment_status,
  gender_policy,
  group_member_status,
  group_status,
  invitation_status,
  reservation_status,
  room_status,
  student_gender,
} from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AssignGroupRoomDto, CreateGroupDto, InviteMemberDto, RespondInvitationDto } from './dto.js';

const MAX_GROUP_MEMBERS = 4;

@Injectable()
export class GroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private readonly groupInclude = {
    student_profiles: { select: { id: true, nim: true, full_name: true, gender: true } },
    reservation_group_members: {
      where: { status: { in: [group_member_status.JOINED, group_member_status.READY, group_member_status.INVITED] } },
      include: {
        reservations: {
          include: {
            student_profiles: { select: { id: true, nim: true, full_name: true, gender: true, user_id: true } },
            room_assignments: { include: { rooms: { include: { buildings: true } } } },
          },
        },
      },
    },
    group_invitations: {
      orderBy: { created_at: 'desc' as const },
      include: {
        student_profiles_group_invitations_invited_student_idTostudent_profiles: {
          select: { id: true, nim: true, full_name: true },
        },
      },
    },
  };

  async mine(userId: string) {
    const profile = await this.requireProfile(userId);
    const groups = await this.prisma.reservation_groups.findMany({
      where: {
        OR: [
          { created_by: profile.id },
          {
            reservation_group_members: {
              some: {
                status: { in: [group_member_status.JOINED, group_member_status.READY] },
                reservations: { student_id: profile.id },
              },
            },
          },
        ],
      },
      orderBy: { created_at: 'desc' },
      include: this.groupInclude,
    });

    const invitations = await this.prisma.group_invitations.findMany({
      where: { invited_student_id: profile.id, status: invitation_status.PENDING },
      orderBy: { created_at: 'desc' },
      include: {
        reservation_groups: {
          include: {
            student_profiles: { select: { full_name: true, nim: true } },
            _count: { select: { reservation_group_members: true } },
          },
        },
      },
    });

    return { groups, invitations };
  }

  async listAll() {
    return this.prisma.reservation_groups.findMany({
      orderBy: { created_at: 'desc' },
      include: this.groupInclude,
    });
  }

  async createGroup(userId: string, dto: CreateGroupDto) {
    const profile = await this.requireFemaleProfile(userId);
    const period = await this.requireActivePeriod();

    return this.prisma.$transaction(async (tx) => {
      await this.ensureNoActiveGroupMembership(tx, profile.id);

      let reservation = await tx.reservations.findFirst({
        where: {
          student_id: profile.id,
          academic_period_id: period.id,
          status: { in: [reservation_status.DRAFT, reservation_status.SUBMITTED] },
        },
      });

      if (!reservation) {
        const existingActive = await tx.reservations.findFirst({
          where: {
            student_id: profile.id,
            academic_period_id: period.id,
            status: { notIn: [reservation_status.CANCELLED, reservation_status.EXPIRED, reservation_status.COMPLETED] },
          },
        });
        if (existingActive) {
          throw new ConflictException('Anda sudah memiliki reservasi aktif pada periode ini.');
        }

        reservation = await tx.reservations.create({
          data: {
            student_id: profile.id,
            academic_period_id: period.id,
            status: reservation_status.DRAFT,
            occupancy_type: dto.occupancyType ?? null,
          },
        });
      }

      const invitationCode = `GRP-${randomBytes(3).toString('hex').toUpperCase()}`;
      const group = await tx.reservation_groups.create({
        data: {
          invitation_code: invitationCode,
          created_by: profile.id,
          status: group_status.DRAFT,
        },
      });

      await tx.reservation_group_members.create({
        data: {
          group_id: group.id,
          reservation_id: reservation.id,
          status: group_member_status.JOINED,
          joined_at: new Date(),
        },
      });

      await tx.audit_logs.create({
        data: {
          user_id: userId,
          action: 'CREATE_GROUP',
          entity_type: 'reservation_group',
          entity_id: group.id,
          new_values: { invitationCode },
          result: 'SUCCESS',
        },
      });

      return tx.reservation_groups.findUnique({ where: { id: group.id }, include: this.groupInclude });
    });
  }

  async inviteMember(groupId: string, userId: string, dto: InviteMemberDto) {
    const profile = await this.requireFemaleProfile(userId);
    const group = await this.prisma.reservation_groups.findUnique({
      where: { id: groupId },
      include: {
        reservation_group_members: {
          where: { status: { in: [group_member_status.JOINED, group_member_status.READY] } },
        },
        group_invitations: { where: { status: invitation_status.PENDING } },
      },
    });
    if (!group) throw new NotFoundException('Kelompok tidak ditemukan.');
    if (group.created_by !== profile.id) {
      throw new ForbiddenException('Hanya ketua kelompok yang dapat mengundang anggota.');
    }
    if (group.status !== group_status.DRAFT && group.status !== group_status.INVITING) {
      throw new BadRequestException('Kelompok sudah diajukan atau selesai.');
    }

    const activeCount = group.reservation_group_members.length + group.group_invitations.length;
    if (activeCount >= MAX_GROUP_MEMBERS) {
      throw new BadRequestException(`Maksimal anggota kelompok (termasuk undangan tertunda) adalah ${MAX_GROUP_MEMBERS} orang.`);
    }

    const q = dto.identifier.trim();
    const target = await this.prisma.student_profiles.findFirst({
      where: {
        OR: [{ nim: q }, { users: { email: q.toLowerCase() } }],
      },
      include: { users: { select: { id: true, is_active: true } } },
    });
    if (!target || !target.users.is_active) {
      throw new NotFoundException('Mahasiswi dengan NIM atau email tersebut tidak ditemukan.');
    }
    if (target.id === profile.id) {
      throw new BadRequestException('Anda tidak dapat mengundang diri sendiri.');
    }
    if (target.gender !== student_gender.FEMALE) {
      throw new BadRequestException('Anggota kelompok harus berjenis kelamin perempuan (khusus putri).');
    }

    const existingInvite = await this.prisma.group_invitations.findFirst({
      where: { group_id: groupId, invited_student_id: target.id, status: invitation_status.PENDING },
    });
    if (existingInvite) {
      throw new ConflictException('Undangan untuk mahasiswi ini masih menunggu respon.');
    }

    const invitation = await this.prisma.$transaction(async (tx) => {
      await this.ensureNoActiveGroupMembership(tx, target.id);
      if (group.status === group_status.DRAFT) {
        await tx.reservation_groups.update({ where: { id: groupId }, data: { status: group_status.INVITING } });
      }
      return tx.group_invitations.create({
        data: {
          group_id: groupId,
          invited_student_id: target.id,
          invited_by: profile.id,
          status: invitation_status.PENDING,
          expires_at: new Date(Date.now() + 72 * 60 * 60 * 1000),
        },
      });
    });

    await this.notifications.dispatch({
      userId: target.users.id,
      title: 'Undangan Reservasi Kelompok',
      message: `${profile.full_name} mengundang Anda bergabung ke kelompok asrama putri (Kode: ${group.invitation_code}).`,
      channel: 'IN_APP',
      metadata: { groupId, invitationId: invitation.id },
    });

    return invitation;
  }

  async respondInvitation(invitationId: string, userId: string, dto: RespondInvitationDto) {
    const profile = await this.requireFemaleProfile(userId);
    const period = await this.requireActivePeriod();

    return this.prisma.$transaction(async (tx) => {
      const invitation = await tx.group_invitations.findUnique({
        where: { id: invitationId },
        include: { reservation_groups: true },
      });
      if (!invitation || invitation.invited_student_id !== profile.id) {
        throw new NotFoundException('Undangan kelompok tidak ditemukan.');
      }
      if (invitation.status !== invitation_status.PENDING) {
        throw new BadRequestException('Undangan ini sudah direspons atau kedaluwarsa.');
      }
      if (invitation.expires_at && invitation.expires_at < new Date()) {
        await tx.group_invitations.update({ where: { id: invitationId }, data: { status: invitation_status.EXPIRED } });
        throw new BadRequestException('Undangan kelompok telah kedaluwarsa.');
      }

      if (dto.action === 'REJECT') {
        return tx.group_invitations.update({
          where: { id: invitationId },
          data: { status: invitation_status.REJECTED, responded_at: new Date() },
        });
      }

      await this.ensureNoActiveGroupMembership(tx, profile.id);
      const memberCount = await tx.reservation_group_members.count({
        where: {
          group_id: invitation.group_id,
          status: { in: [group_member_status.JOINED, group_member_status.READY] },
        },
      });
      if (memberCount >= MAX_GROUP_MEMBERS) {
        throw new ConflictException(`Kapasitas maksimal kelompok (${MAX_GROUP_MEMBERS} orang) sudah terpenuhi.`);
      }

      let reservation = await tx.reservations.findFirst({
        where: {
          student_id: profile.id,
          academic_period_id: period.id,
          status: { in: [reservation_status.DRAFT, reservation_status.SUBMITTED] },
        },
      });
      if (!reservation) {
        reservation = await tx.reservations.create({
          data: {
            student_id: profile.id,
            academic_period_id: period.id,
            status: reservation_status.DRAFT,
          },
        });
      }

      await tx.reservation_group_members.create({
        data: {
          group_id: invitation.group_id,
          reservation_id: reservation.id,
          status: group_member_status.JOINED,
          joined_at: new Date(),
        },
      });

      return tx.group_invitations.update({
        where: { id: invitationId },
        data: { status: invitation_status.ACCEPTED, responded_at: new Date() },
      });
    });
  }

  async joinByCode(userId: string, invitationCode: string) {
    const profile = await this.requireFemaleProfile(userId);
    const period = await this.requireActivePeriod();
    const code = invitationCode.trim().toUpperCase();

    return this.prisma.$transaction(async (tx) => {
      const group = await tx.reservation_groups.findUnique({ where: { invitation_code: code } });
      if (!group) throw new NotFoundException('Kode undangan kelompok tidak ditemukan.');
      if (group.status !== group_status.DRAFT && group.status !== group_status.INVITING) {
        throw new BadRequestException('Kelompok ini sudah tidak menerima anggota baru.');
      }

      await this.ensureNoActiveGroupMembership(tx, profile.id);
      const memberCount = await tx.reservation_group_members.count({
        where: {
          group_id: group.id,
          status: { in: [group_member_status.JOINED, group_member_status.READY] },
        },
      });
      if (memberCount >= MAX_GROUP_MEMBERS) {
        throw new ConflictException(`Kelompok sudah mencapai batas maksimal ${MAX_GROUP_MEMBERS} anggota.`);
      }

      let reservation = await tx.reservations.findFirst({
        where: {
          student_id: profile.id,
          academic_period_id: period.id,
          status: { in: [reservation_status.DRAFT, reservation_status.SUBMITTED] },
        },
      });
      if (!reservation) {
        reservation = await tx.reservations.create({
          data: {
            student_id: profile.id,
            academic_period_id: period.id,
            status: reservation_status.DRAFT,
          },
        });
      }

      await tx.reservation_group_members.create({
        data: {
          group_id: group.id,
          reservation_id: reservation.id,
          status: group_member_status.JOINED,
          joined_at: new Date(),
        },
      });

      return tx.reservation_groups.findUnique({ where: { id: group.id }, include: this.groupInclude });
    });
  }

  async submitGroup(groupId: string, userId: string) {
    const profile = await this.requireFemaleProfile(userId);
    return this.prisma.$transaction(async (tx) => {
      const group = await tx.reservation_groups.findUnique({
        where: { id: groupId },
        include: {
          reservation_group_members: {
            where: { status: { in: [group_member_status.JOINED, group_member_status.READY] } },
          },
        },
      });
      if (!group) throw new NotFoundException('Kelompok tidak ditemukan.');
      if (group.created_by !== profile.id) {
        throw new ForbiddenException('Hanya ketua kelompok yang dapat mengajukan kelompok.');
      }
      if (group.reservation_group_members.length < 2) {
        throw new BadRequestException('Kelompok minimal terdiri dari 2 mahasiswi sebelum diajukan.');
      }

      const now = new Date();
      for (const m of group.reservation_group_members) {
        await tx.reservation_group_members.update({
          where: { id: m.id },
          data: { status: group_member_status.READY },
        });
        await tx.reservations.update({
          where: { id: m.reservation_id },
          data: { status: reservation_status.SUBMITTED, submitted_at: now },
        });
      }

      return tx.reservation_groups.update({
        where: { id: groupId },
        data: { status: group_status.SUBMITTED, submitted_at: now },
        include: this.groupInclude,
      });
    });
  }

  async assignRoom(groupId: string, actorId: string, dto: AssignGroupRoomDto) {
    const period = await this.requireActivePeriod();

    const updated = await this.prisma.$transaction(async (tx) => {
      const group = await tx.reservation_groups.findUnique({
        where: { id: groupId },
        include: {
          reservation_group_members: {
            where: { status: { in: [group_member_status.JOINED, group_member_status.READY] } },
            include: {
              reservations: {
                include: { student_profiles: true },
              },
            },
          },
        },
      });
      if (!group) throw new NotFoundException('Kelompok tidak ditemukan.');
      if (group.status === group_status.COMPLETED || group.status === group_status.CANCELLED) {
        throw new BadRequestException('Kelompok sudah selesai atau dibatalkan.');
      }
      const members = group.reservation_group_members;
      if (!members.length) {
        throw new BadRequestException('Kelompok belum memiliki anggota aktif.');
      }

      await tx.$queryRaw`SELECT id FROM public.rooms WHERE id = ${dto.roomId}::uuid FOR UPDATE`;

      const room = await tx.rooms.findUnique({
        where: { id: dto.roomId },
        include: {
          buildings: true,
          room_rates: { where: { effective_until: null } },
        },
      });
      if (!room || !room.buildings.is_active || room.status !== room_status.AVAILABLE) {
        throw new BadRequestException('Kamar tujuan tidak tersedia.');
      }
      if (room.buildings.gender_policy === gender_policy.MALE_ONLY) {
        throw new BadRequestException('Kelompok mahasiswi tidak dapat ditempatkan di gedung khusus putra.');
      }

      const activeAssignments = await tx.room_assignments.count({
        where: {
          room_id: room.id,
          status: { in: [assignment_status.RESERVED, assignment_status.OCCUPIED] },
          start_date: { lt: period.end_date },
          end_date: { gt: period.start_date },
        },
      });
      if (activeAssignments + members.length > room.capacity) {
        throw new ConflictException(
          `Sisa kapasitas kamar (${room.capacity - activeAssignments}) tidak mencukupi untuk ${members.length} anggota kelompok.`,
        );
      }

      const selectedOccupancy =
        dto.occupancyType || room.room_rates[0]?.occupancy_type || null;

      for (const m of members) {
        await tx.room_assignments.create({
          data: {
            reservation_id: m.reservation_id,
            room_id: room.id,
            start_date: period.start_date,
            end_date: period.end_date,
            status: assignment_status.RESERVED,
            assigned_by: actorId,
          },
        });
        await tx.reservations.update({
          where: { id: m.reservation_id },
          data: {
            status: reservation_status.ALLOCATED,
            occupancy_type: selectedOccupancy,
          },
        });
        await tx.reservation_status_histories.create({
          data: {
            reservation_id: m.reservation_id,
            old_status: m.reservations.status,
            new_status: reservation_status.ALLOCATED,
            changed_by: actorId,
            reason: `Penempatan kamar kelompok ${group.invitation_code} ke ${room.buildings.name} Kamar ${room.room_number}.`,
          },
        });
      }

      if (activeAssignments + members.length >= room.capacity) {
        await tx.rooms.update({
          where: { id: room.id },
          data: { status: room_status.OCCUPIED },
        });
      }

      await tx.audit_logs.create({
        data: {
          user_id: actorId,
          action: 'ASSIGN_GROUP_ROOM',
          entity_type: 'reservation_group',
          entity_id: groupId,
          new_values: { roomId: room.id, memberCount: members.length },
          result: 'SUCCESS',
        },
      });

      return tx.reservation_groups.update({
        where: { id: groupId },
        data: { status: group_status.COMPLETED, resolved_at: new Date() },
        include: this.groupInclude,
      });
    });

    for (const m of updated?.reservation_group_members ?? []) {
      await this.notifications.dispatch({
        userId: m.reservations.student_profiles.user_id,
        title: 'Penempatan Kamar Kelompok',
        message: `Kelompok ${updated!.invitation_code} telah ditempatkan oleh staf asrama. Silakan lanjutkan proses pembayaran.`,
        channel: 'IN_APP',
        metadata: { groupId },
      });
    }

    return updated;
  }

  private async requireProfile(userId: string) {
    const profile = await this.prisma.student_profiles.findUnique({ where: { user_id: userId } });
    if (!profile) throw new ForbiddenException('Profil mahasiswa tidak ditemukan.');
    return profile;
  }

  private async requireFemaleProfile(userId: string) {
    const profile = await this.requireProfile(userId);
    if (profile.gender !== student_gender.FEMALE) {
      throw new ForbiddenException('Fitur kelompok kamar hanya tersedia untuk mahasiswi (putri).');
    }
    return profile;
  }

  private async requireActivePeriod() {
    const now = new Date();
    const period = await this.prisma.academic_periods.findFirst({
      where: { is_active: true, registration_open_at: { lte: now }, registration_close_at: { gte: now } },
    });
    if (!period) throw new BadRequestException('Tidak ada periode pendaftaran aktif saat ini.');
    return period;
  }

  private async ensureNoActiveGroupMembership(tx: any, studentId: string) {
    const existing = await tx.reservation_group_members.findFirst({
      where: {
        status: { in: [group_member_status.JOINED, group_member_status.READY] },
        reservations: { student_id: studentId },
        reservation_groups: {
          status: { notIn: [group_status.CANCELLED, group_status.EXPIRED] },
        },
      },
    });
    if (existing) {
      throw new ConflictException('Mahasiswi sudah tergabung dalam kelompok aktif lain.');
    }
  }
}
