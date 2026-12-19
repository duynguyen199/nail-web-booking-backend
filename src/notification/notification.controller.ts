import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { NotificationService } from './notification.service';
import { CreateNotificationDto } from './dto/create-notification.dto';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { RolesGuard } from 'src/auth/roles.guard';
import { Roles } from 'src/auth/roles.decorator';
import { AuthenticatedRequest } from 'src/auth/authenticated-request';

@Controller('notification')
@ApiTags('notifications')
@ApiBearerAuth('access-token')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Create a notification. Administrators only.' })
  @ApiResponse({
    status: 201,
    description: 'Notification created successfully',
  })
  create(@Body() dto: CreateNotificationDto) {
    return this.notificationService.createNotification(dto.userId, dto.type, {
      title: dto.title,
      body: dto.body,
    });
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary: 'List the signed-in user’s notifications, newest first',
  })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'unread', required: false })
  @ApiResponse({
    status: 200,
    description: 'A page of the caller’s notifications',
  })
  findMine(
    @Req() req: AuthenticatedRequest,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('unread') unread?: string,
  ) {
    return this.notificationService.listForUser(requireUser(req).id, {
      cursor,
      limit,
      unread,
    });
  }

  @Get('unread-count')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Count the caller’s unread notifications' })
  async unreadCount(@Req() req: AuthenticatedRequest) {
    return {
      unreadCount: await this.notificationService.unreadCount(
        requireUser(req).id,
      ),
    };
  }

  @Post('read-all')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Mark every notification for the caller as read' })
  markAllRead(@Req() req: AuthenticatedRequest) {
    return this.notificationService.markAllRead(requireUser(req).id);
  }

  @Get('admin')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'List notifications across accounts. Administrators only.',
  })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false })
  findAll(@Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.notificationService.listAll({ cursor, limit });
  }

  @Get(':userId')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({
    summary:
      'List one account’s notifications. The caller must be that user or an administrator.',
  })
  @ApiParam({ name: 'userId', description: 'User ID to filter notifications' })
  findByUser(
    @Req() req: AuthenticatedRequest,
    @Param('userId') userId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('unread') unread?: string,
  ) {
    return this.notificationService.findByUser(requireUser(req), userId, {
      cursor,
      limit,
      unread,
    });
  }

  @Patch(':id/read')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Mark one of the caller’s notifications as read' })
  @ApiParam({ name: 'id', description: 'Notification ID' })
  markAsRead(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.notificationService.markRead(requireUser(req), id);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Delete one of the caller’s notifications' })
  remove(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.notificationService.removeOwn(requireUser(req), id);
  }
}

function requireUser(req: AuthenticatedRequest) {
  if (!req.user) throw new UnauthorizedException();
  return req.user;
}
