import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { user_role } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CsrfGuard } from '../auth/guards/csrf.guard.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { JoinWaitingListDto, OfferRoomDto, RespondOfferDto } from './dto.js';
import { WaitingListService } from './waiting-list.service.js';

@ApiTags('Waiting List')
@ApiBearerAuth()
@Controller('waiting-list')
@UseGuards(JwtAuthGuard, RolesGuard)
export class WaitingListController {
  constructor(private readonly service: WaitingListService) {}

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

  @Post('join')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.USER)
  join(@CurrentUser('sub') userId: string, @Body() dto: JoinWaitingListDto) {
    return this.service.join(userId, dto);
  }

  @Post('entries/:id/offer')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  offerRoom(@Param('id') id: string, @CurrentUser('sub') actorId: string, @Body() dto: OfferRoomDto) {
    return this.service.offerRoom(id, actorId, dto);
  }

  @Patch('offers/:id')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.USER)
  respondOffer(@Param('id') id: string, @CurrentUser('sub') userId: string, @Body() dto: RespondOfferDto) {
    return this.service.respondOffer(id, userId, dto);
  }

  @Post('expire-overdue')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  expireOverdue() {
    return this.service.expireOverdueOffers();
  }
}
