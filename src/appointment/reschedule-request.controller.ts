import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
} from '@nestjs/swagger';
import { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { Roles } from 'src/auth/roles.decorator';
import { RolesGuard } from 'src/auth/roles.guard';
import { CreateRescheduleRequestDto } from './dto/create-reschedule-request.dto';
import { RescheduleRequestService } from './reschedule-request.service';

@Controller('appointment/reschedule-requests')
export class RescheduleRequestController {
  constructor(private readonly requests: RescheduleRequestService) {}

  @Get('preview')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Preview which confirmed visits would move by a delay, without changing them.',
  })
  @ApiQuery({ name: 'delayMinutes', required: true, example: 30 })
  @ApiOkResponse({
    description: 'Affected visits and whether each new time is open',
  })
  preview(
    @Req() req: AuthenticatedRequest,
    @Query('delayMinutes', ParseIntPipe) delayMinutes: number,
  ) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.requests.preview(
      { id: user.id, role: user.role },
      delayMinutes,
    );
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('CLIENT', 'NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'List reschedule requests for the signed-in person',
  })
  @ApiQuery({ name: 'status', required: false })
  list(@Req() req: AuthenticatedRequest, @Query('status') status?: string) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.requests.list({ id: user.id, role: user.role }, status);
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Ask one or more clients to approve a later time. The confirmed appointment stays reserved.',
  })
  @ApiBody({ type: CreateRescheduleRequestDto })
  @ApiCreatedResponse({
    description: 'A separate pending request for each selected visit',
  })
  @ApiConflictResponse({
    description: 'A request is already pending or the proposed times overlap',
  })
  create(
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateRescheduleRequestDto,
  ) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    const appointmentIds =
      body.appointmentIds ?? (body.appointmentId ? [body.appointmentId] : []);
    return this.requests.create(
      { id: user.id, role: user.role },
      {
        appointmentIds,
        delayMinutes: body.delayMinutes,
        proposedStartAt: body.proposedStartAt,
        reason: body.reason,
        personalizedMessage: body.personalizedMessage,
      },
    );
  }

  @Post(':id/accept')
  @UseGuards(RolesGuard)
  @Roles('CLIENT')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Accept the proposed time. The same appointment moves and keeps its price, duration, and reference photos.',
  })
  @ApiConflictResponse({
    description:
      'The request was already answered or the time is no longer open',
  })
  accept(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.requests.accept({ id: user.id, role: user.role }, id);
  }

  @Post(':id/decline')
  @UseGuards(RolesGuard)
  @Roles('CLIENT')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Decline the proposed time and keep the original appointment',
  })
  decline(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.requests.decline({ id: user.id, role: user.role }, id);
  }

  @Post(':id/withdraw')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Withdraw a pending request. The original appointment stays in place.',
  })
  withdraw(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.requests.withdraw({ id: user.id, role: user.role }, id);
  }
}
