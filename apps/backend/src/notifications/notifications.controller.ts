import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { user_role } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { CsrfGuard } from '../auth/guards/csrf.guard.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { NotificationsService } from './notifications.service.js';

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
@UseGuards(JwtAuthGuard, RolesGuard)
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get('mine')
  mine(@CurrentUser('sub') userId: string) {
    return this.service.mine(userId);
  }

  @Patch(':id/read')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  markRead(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.service.markRead(id, userId);
  }

  @Patch('read-all')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  markAllRead(@CurrentUser('sub') userId: string) {
    return this.service.markAllRead(userId);
  }

  @Get()
  @Roles(user_role.ADMIN, user_role.STAFF)
  listAll() {
    return this.service.listAll();
  }

  @Post('test')
  @ApiSecurity('csrf-token')
  @UseGuards(CsrfGuard)
  @Roles(user_role.ADMIN)
  sendTest(
    @CurrentUser('sub') userId: string,
    @Body() body: { channel?: 'IN_APP' | 'EMAIL' | 'WHATSAPP'; title?: string; message?: string },
  ) {
    return this.service.dispatch({
      userId,
      channel: body.channel ?? 'IN_APP',
      title: body.title || 'Uji Notifikasi SIRASMA',
      message: body.message || 'Notifikasi sistem SIRASMA berhasil diuji.',
    });
  }
}
