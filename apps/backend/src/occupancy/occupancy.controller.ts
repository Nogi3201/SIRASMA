import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { user_role } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CsrfGuard } from '../auth/guards/csrf.guard.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import {
  CheckoutDto,
  CheckoutReviewDto,
  HousingExtensionDto,
  ReviewOperationalRequestDto,
  RoomTransferDto,
} from './dto.js';
import { OccupancyService } from './occupancy.service.js';

@ApiTags('Occupancy')
@ApiBearerAuth()
@Controller('occupancy')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OccupancyController {
  constructor(private readonly service: OccupancyService) {}

  @Get('mine')
  @Roles(user_role.USER)
  mine(@CurrentUser('sub') id: string) {
    return this.service.mine(id);
  }

  @Get()
  @Roles(user_role.ADMIN, user_role.STAFF)
  list() {
    return this.service.list();
  }

  @Get('history/mine')
  @Roles(user_role.USER)
  historyMine(@CurrentUser('sub') id: string) {
    return this.service.historyMine(id);
  }

  @Get('history')
  @Roles(user_role.ADMIN, user_role.STAFF)
  historyAll() {
    return this.service.historyAll();
  }

  @Post(':id/check-in')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  checkIn(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.service.checkIn(id, userId);
  }

  @Post(':id/check-out')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.USER)
  request(@Param('id') id: string, @CurrentUser('sub') userId: string, @Body() dto: CheckoutDto) {
    return this.service.requestCheckout(id, userId, dto);
  }

  @Patch('check-out/:id')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  review(@Param('id') id: string, @CurrentUser('sub') userId: string, @Body() dto: CheckoutReviewDto) {
    return this.service.reviewCheckout(id, userId, dto);
  }

  @Get('transfers/mine')
  @Roles(user_role.USER)
  myTransfers(@CurrentUser('sub') userId: string) {
    return this.service.myTransfers(userId);
  }

  @Get('transfers')
  @Roles(user_role.ADMIN, user_role.STAFF)
  listTransfers() {
    return this.service.listTransfers();
  }

  @Post('transfers')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.USER)
  requestTransfer(@CurrentUser('sub') userId: string, @Body() dto: RoomTransferDto) {
    return this.service.requestTransfer(userId, dto);
  }

  @Patch('transfers/:id')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  reviewTransfer(
    @Param('id') id: string,
    @CurrentUser('sub') actorId: string,
    @Body() dto: ReviewOperationalRequestDto,
  ) {
    return this.service.reviewTransfer(id, actorId, dto);
  }

  @Get('extensions/mine')
  @Roles(user_role.USER)
  myExtensions(@CurrentUser('sub') userId: string) {
    return this.service.myExtensions(userId);
  }

  @Get('extensions')
  @Roles(user_role.ADMIN, user_role.STAFF)
  listExtensions() {
    return this.service.listExtensions();
  }

  @Post('extensions')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.USER)
  requestExtension(@CurrentUser('sub') userId: string, @Body() dto: HousingExtensionDto) {
    return this.service.requestExtension(userId, dto);
  }

  @Patch('extensions/:id')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.ADMIN, user_role.STAFF)
  reviewExtension(
    @Param('id') id: string,
    @CurrentUser('sub') actorId: string,
    @Body() dto: ReviewOperationalRequestDto,
  ) {
    return this.service.reviewExtension(id, actorId, dto);
  }
}
