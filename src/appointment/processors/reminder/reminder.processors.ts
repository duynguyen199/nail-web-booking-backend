import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Job } from 'bullmq';
import { AppointmentStatus } from 'generated/prisma';
import { reminderMessage } from 'src/appointment/reminder-message';
import { PrismaService } from 'src/prisma/prisma.service';
import { SmsService } from 'src/sms/sms.service';

@Injectable()
@Processor('reminderQueue')
export class ReminderProcessors extends WorkerHost {
  constructor(
    private prismaService: PrismaService,
    private sms: SmsService,
  ) {
    super();
  }

  async process(job: Job<{ appointmentId: string; startAt?: string }>) {
    const { appointmentId, startAt } = job.data;
    const appointment = await this.prismaService.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        client: true,
        tech: { include: { nailTechProfile: { select: { timeZone: true } } } },
      },
    });
    if (!appointment || appointment.status !== AppointmentStatus.CONFIRMED)
      return;
    if (appointment.reminderSentAt) return;
    if (startAt && appointment.startAt.toISOString() !== startAt) return;
    const claimed = await this.prismaService.appointment.updateMany({
      where: {
        id: appointmentId,
        status: AppointmentStatus.CONFIRMED,
        reminderSentAt: null,
      },
      data: { reminderSentAt: new Date() },
    });
    if (claimed.count !== 1) return;
    const message = reminderMessage({
      appointmentId,
      startAt: appointment.startAt,
      timeZone: appointment.tech.nailTechProfile?.timeZone ?? 'UTC',
      frontendUrl: process.env.FRONTEND_URL ?? process.env.APP_PUBLIC_URL ?? '',
    });
    try {
      await this.sms.sendSms(appointment.client.phoneNumber, message);
    } catch (error: unknown) {
      await this.prismaService.appointment.updateMany({
        where: { id: appointmentId, reminderSentAt: { not: null } },
        data: { reminderSentAt: null },
      });
      throw error;
    }
  }
}
