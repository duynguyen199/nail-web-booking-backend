import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Job } from 'bullmq';
import { AppointmentStatus, NotificationType } from 'generated/prisma';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { publishExpiredRequests } from 'src/reschedule/expire-requests';
import { claimNoShow } from 'src/scheduling/no-show';
import { readSchedulingPolicy } from 'src/scheduling/policy';

@Injectable()
@Processor('autoCancel')
export class AutoCancelProcessor extends WorkerHost {
  constructor(
    private prisma: PrismaService,
    private notification: NotificationService,
  ) {
    super();
  }

  async process(job: Job<{ appointmentId: string; startAt?: string }>) {
    await publishExpiredRequests(this.prisma, this.notification);
    const { appointmentId, startAt } = job.data;
    const existing = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: { checkins: true },
    });
    if (!existing || existing.status !== AppointmentStatus.CONFIRMED) return;
    if (existing.checkins.length > 0) return;
    if (startAt && existing.startAt.toISOString() !== startAt) return;
    const deadline =
      existing.startAt.getTime() +
      readSchedulingPolicy().noShowAfterMinutes * 60_000;
    if (Date.now() < deadline) return;

    const claimed = await claimNoShow(this.prisma, appointmentId, startAt);
    if (!claimed.changed || !claimed.clientId) return;
    try {
      await this.notification.createNotification(
        claimed.clientId,
        NotificationType.APPOINTMENT_NO_SHOW,
        {
          title: 'Appointment marked as No-Show',
          body: 'You missed your check-in window.',
        },
      );
    } catch (error: unknown) {
      await this.prisma.appointment.updateMany({
        where: { id: appointmentId, status: AppointmentStatus.NO_SHOW },
        data: { status: AppointmentStatus.CONFIRMED },
      });
      throw error;
    }
  }
}
