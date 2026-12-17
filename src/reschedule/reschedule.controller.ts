import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { clientAddress, RequestRateLimiter } from 'src/auth/rate-limit';
import { Roles } from 'src/auth/roles.decorator';
import { RolesGuard } from 'src/auth/roles.guard';
import {
  CreateRescheduleRequestsDto,
  PreviewRescheduleDto,
} from './dto/reschedule-request.dto';
import { RescheduleService } from './reschedule.service';

@ApiTags('Appointment reschedule')
@Controller('appointment-reschedule')
export class RescheduleController {
  constructor(
    private readonly reschedule: RescheduleService,
    private readonly rates: RequestRateLimiter,
  ) {}

  @Post('preview')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Preview confirmed appointments a delay or a new time would affect. Nothing is saved.',
  })
  @ApiOkResponse({
    description: 'Affected appointments and whether each proposed time is free',
  })
  preview(
    @Req() req: AuthenticatedRequest,
    @Body() body: PreviewRescheduleDto,
  ) {
    const actor = this.actor(req);
    this.limit(req, actor.id);
    return this.reschedule.preview(actor, body);
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Send one reschedule request per selected confirmed appointment. The original time stays reserved until the client accepts.',
  })
  @ApiCreatedResponse({
    description: 'Separate pending requests, one per appointment',
  })
  @ApiConflictResponse({
    description:
      'A proposed time conflicts with a booking or another pending request',
  })
  create(
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateRescheduleRequestsDto,
  ) {
    const actor = this.actor(req);
    this.limit(req, actor.id);
    return this.reschedule.create(actor, body);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('CLIENT', 'NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'List reschedule requests for the signed-in client or technician. Administrators can see every request.',
  })
  @ApiQuery({ name: 'status', required: false })
  @ApiOkResponse({
    description: 'Reschedule requests and the snapshotted appointment',
  })
  list(@Req() req: AuthenticatedRequest, @Query('status') status?: string) {
    return this.reschedule.list(this.actor(req), status);
  }

  @Post(':id/accept')
  @UseGuards(RolesGuard)
  @Roles('CLIENT')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Accept the proposed time. The original appointment becomes RESCHEDULED and a confirmed appointment keeps the same service, price, duration, and design. A later delay on a confirmed visit can be accepted after the original end until the proposed start. Check-in, cancellation, completion, and any other resolution cannot be accepted. Availability is checked again inside the transaction.',
  })
  @ApiConflictResponse({
    description:
      'The request was already answered, the proposed start has passed, the visit was resolved, or the time is no longer free. The original appointment is kept. A passed proposal expires. A taken proposal is closed so another time can be sent.',
  })
  accept(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const actor = this.actor(req);
    this.limit(req, actor.id);
    return this.reschedule.accept(actor, id);
  }

  @Post(':id/decline')
  @UseGuards(RolesGuard)
  @Roles('CLIENT')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Decline the proposal and keep the original appointment.',
  })
  decline(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const actor = this.actor(req);
    this.limit(req, actor.id);
    return this.reschedule.decline(actor, id);
  }

  @Post(':id/withdraw')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Withdraw a pending request. The original appointment is unchanged.',
  })
  withdraw(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const actor = this.actor(req);
    this.limit(req, actor.id);
    return this.reschedule.withdraw(actor, id);
  }

  private actor(req: AuthenticatedRequest) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return { id: user.id, role: user.role };
  }

  private limit(req: AuthenticatedRequest, userId: string): void {
    this.rates.consume(
      'reschedule',
      `${userId}:${clientAddress(undefined, req.ip ?? '')}`,
    );
  }
}
