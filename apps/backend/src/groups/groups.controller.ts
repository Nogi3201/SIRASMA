import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { user_role } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CsrfGuard } from '../auth/guards/csrf.guard.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { AssignGroupRoomDto, CreateGroupDto, InviteMemberDto, JoinByCodeDto, RespondInvitationDto } from './dto.js';
import { GroupsService } from './groups.service.js';

@ApiTags('Groups')
@ApiBearerAuth()
@Controller('groups')
@UseGuards(JwtAuthGuard, RolesGuard)
export class GroupsController {
  constructor(private readonly service: GroupsService) {}

  @Get('mine')
  @Roles(user_role.USER)
  mine(@CurrentUser('sub') userId: string) {
    return this.service.mine(userId);
  }

  @Get()
  @Roles(user_role.ADMIN, user_role.STAFF)
  listAll() {
    return this.service.listAll();
  }

  @Post()
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.USER)
  createGroup(@CurrentUser('sub') userId: string, @Body() dto: CreateGroupDto) {
    return this.service.createGroup(userId, dto);
  }

  @Post(':id/invite')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.USER)
  invite(@Param('id') id: string, @CurrentUser('sub') userId: string, @Body() dto: InviteMemberDto) {
    return this.service.inviteMember(id, userId, dto);
  }

  @Patch('invitations/:id')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.USER)
  respond(@Param('id') id: string, @CurrentUser('sub') userId: string, @Body() dto: RespondInvitationDto) {
    return this.service.respondInvitation(id, userId, dto);
  }

  @Post('join')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.USER)
  joinByCode(@CurrentUser('sub') userId: string, @Body() dto: JoinByCodeDto) {
    return this.service.joinByCode(userId, dto.invitationCode);
  }

  @Post(':id/submit')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.USER)
  submit(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.service.submitGroup(id, userId);
  }

  @Post(':id/assign-room')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  assignRoom(@Param('id') id: string, @CurrentUser('sub') actorId: string, @Body() dto: AssignGroupRoomDto) {
    return this.service.assignRoom(id, actorId, dto);
  }
}
