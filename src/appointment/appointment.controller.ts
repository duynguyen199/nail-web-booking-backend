import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AppointmentService } from './appointment.service';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { Appointment } from 'generated/prisma';
import { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { RolesGuard } from 'src/auth/roles.guard';
import { Roles } from 'src/auth/roles.decorator';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { CancelAppointmentDto } from './dto/cancel-appointment.dto';
import { DenyAppointmentDto } from './dto/deny-appointment-dto';
import { RescheduleAppointmentDto } from './dto/reschedule-appointment.dto';

@Controller('appointment')
export class AppointmentController {
  constructor(private readonly appointmentService: AppointmentService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles('CLIENT', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Book a technician. techId is the technician user id or profile id and is stored as the user id. Price, duration, currency, service name, and design are snapshotted.',
  })
  @ApiCreatedResponse({
    description: 'Pending appointment with price and duration snapshots',
  })
  @ApiConflictResponse({
    description: 'The technician is already booked for that time',
  })
  @ApiBody({
    type: CreateAppointmentDto,
    examples: {
      valid: {
        summary: 'Valid request example',
        value: {
          clientId: 'bba083a7-3014-419a-b8ed-dec3033ca305',
          techId: 'd47c3ff5-c0f9-48ee-83ec-8830d7f7282f',
          serviceId: '1413fa94-b292-4b02-8ab0-4f03942f72a9',
          startAt: '2025-10-12T10:00:00.000Z',
          reason: 'Full manicure with nail art',
        },
      },
    },
  })
  async makeAppointment(
    @Req() req: AuthenticatedRequest,
    @Body() createAppointmentDto: CreateAppointmentDto,
  ): Promise<Appointment> {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    const appointment = await this.appointmentService.makeAppointment(
      { id: user.id, role: user.role },
      createAppointmentDto,
    );
    if (!appointment)
      throw new BadRequestException('Bad Request for appointment');
    return appointment;
  }

  // @Get()
  // @ApiBearerAuth('access-token')
  // @UseGuards(RolesGuard)
  // @Roles('CLIENT', 'NAIL_TECH', 'ADMIN')
  // @ApiOkResponse({ description: 'List all appointments' })
  // async findAll(): Promise<Appointment[]> {
  //   return this.appointmentService.getAllAppointment();
  // }

  @Patch(':id/confirm')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Confirm an appointment (Tech or Admin only)' })
  @ApiOkResponse({
    description: 'Appointment successfully confirmed',
    schema: {
      example: {
        id: '83e21ad3-2a71-42aa-a7f9-9d2e8db4a55b',
        clientId: 'bba083a7-3014-419a-b8ed-dec3033ca305',
        techId: 'd47c3ff5-c0f9-48ee-83ec-8830d7f7282f',
        serviceId: '1413fa94-b292-4b02-8ab0-4f03942f72a9',
        startAt: '2025-10-12T10:00:00.000Z',
        endAt: '2025-10-12T11:00:00.000Z',
        status: 'CONFIRMED',
        reason: 'Client confirmed and ready for service',
        createdAt: '2025-10-06T19:45:00.000Z',
      },
    },
  })
  @ApiParam({
    name: 'id',
    description: 'Appointment ID to confirm',
    example: '83e21ad3-2a71-42aa-a7f9-9d2e8db4a55b',
  })
  async confirmAppointment(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.appointmentService.confirmAppointment(
      { id: user.id, role: user.role },
      id,
    );
  }

  @Patch(':id/deny')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Deny an appointment (Tech or Admin only)' })
  @ApiParam({
    name: 'id',
    description: 'Appointment ID to deny',
    example: '83e21ad3-2a71-42aa-a7f9-9d2e8db4a55b',
  })
  @ApiBody({
    type: DenyAppointmentDto,
    examples: {
      example: {
        summary: 'Deny appointment with reason',
        value: {
          reason: 'Overlapping appointment with another client',
        },
      },
    },
  })
  @ApiOkResponse({
    description: 'Appointment successfully denied',
    schema: {
      example: {
        id: '83e21ad3-2a71-42aa-a7f9-9d2e8db4a55b',
        status: 'DENIED',
        reason: 'Overlapping appointment with another client',
      },
    },
  })
  async denyAppointment(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: DenyAppointmentDto,
  ) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.appointmentService.denyAppointment(
      { id: user.id, role: user.role },
      id,
      body.reason,
    );
  }

  @Get(':id/eligibility')
  @UseGuards(RolesGuard)
  @Roles('CLIENT', 'NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Server-calculated check-in, cancellation, and reschedule eligibility for one appointment',
  })
  async eligibility(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.appointmentService.eligibilityFor(
      { id: user.id, role: user.role },
      id,
    );
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles('CLIENT', 'NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiQuery({
    name: 'status',
    required: false,
  })
  @ApiQuery({
    name: 'from',
    required: false,
  })
  @ApiQuery({ name: 'to', required: false })
  async getAppointments(
    @Req() req: AuthenticatedRequest,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const user = req.user;
    if (!user) {
      throw new UnauthorizedException();
    }
    return this.appointmentService.getAppointments(
      user.role,
      user.id,
      status,
      from,
      to,
    );
  }
  // appointment.controller.ts
  @Post(':id/checkin')
  @UseGuards(RolesGuard)
  @Roles('CLIENT', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Client checks in for appointment (within 30min grace window)',
  })
  async checkIn(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.appointmentService.checkInAppointment(
      { id: user.id, role: user.role },
      id,
    );
  }

  @Post(':id/cancel')
  @UseGuards(RolesGuard)
  @Roles('CLIENT', 'NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Cancel a pending or confirmed appointment. A client must cancel a confirmed appointment before the notice window.',
  })
  async cancel(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: CancelAppointmentDto,
  ) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.appointmentService.cancelAppointment(
      { id: user.id, role: user.role },
      id,
      body.reason,
    );
  }

  @Post(':id/reschedule')
  @UseGuards(RolesGuard)
  @Roles('CLIENT', 'NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary:
      'Client move. The previous row becomes RESCHEDULED and a new pending appointment keeps the original price and duration. A technician cannot move a confirmed appointment here; the client must accept a reschedule request.',
  })
  @ApiConflictResponse({ description: 'The new time is already booked' })
  async reschedule(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: RescheduleAppointmentDto,
  ) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.appointmentService.rescheduleAppointment(
      { id: user.id, role: user.role },
      id,
      body.startAt,
    );
  }

  @Patch(':id/complete')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete a confirmed or checked-in appointment',
  })
  async complete(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    return this.appointmentService.completeAppointment(
      { id: user.id, role: user.role },
      id,
    );
  }
}
