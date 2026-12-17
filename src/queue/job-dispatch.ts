import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { JobsOptions, Queue } from 'bullmq';
import { NotificationType, Prisma } from 'generated/prisma';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { redactMessage } from 'src/config/redact';
import { readSchedulingPolicy } from 'src/scheduling/policy';

const ATTEMPTS = 5;

type JobPayload = {
  appointmentId: string;
  startAt: string;
};

@Injectable()
export class JobDispatch implements OnModuleInit {
  private readonly logger = new Logger(JobDispatch.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    @InjectQueue('reminderQueue') private readonly reminders: Queue,
    @InjectQueue('autoCancel') private readonly autoCancel: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.recover();
    } catch (error: unknown) {
      this.logger.warn(`Notification recovery skipped: ${messageOf(error)}`);
    }
  }

  async scheduleAppointment(
    appointmentId: string,
    startAt: Date,
  ): Promise<void> {
    const start = startAt.toISOString();
    const reminderAt = startAt.getTime() - 24 * 60 * 60 * 1000;
    await this.enqueue(
      'reminderQueue',
      'sendReminder',
      { appointmentId, startAt: start },
      Math.max(0, reminderAt - Date.now()),
      `reminder:${appointmentId}:${start}`,
    );
    const cancelAt =
      startAt.getTime() + readSchedulingPolicy().noShowAfterMinutes * 60_000;
    await this.enqueue(
      'autoCancel',
      'autoCancel',
      { appointmentId, startAt: start },
      Math.max(0, cancelAt - Date.now()),
      `auto-cancel:${appointmentId}:${start}`,
    );
  }

  async cancelAppointmentJobs(
    appointmentId: string,
    startAt: Date,
  ): Promise<void> {
    const start = startAt.toISOString();
    await this.cancel(`reminder:${appointmentId}:${start}`);
    await this.cancel(`auto-cancel:${appointmentId}:${start}`);
  }

  async recover(): Promise<number> {
    const pending = await this.prisma.notificationOutbox.findMany({
      where: { deliveredAt: null },
      orderBy: { runAt: 'asc' },
      take: 100,
    });
    let recovered = 0;
    for (const row of pending) {
      if (
        row.queue !== 'notification' &&
        row.queue !== 'reminderQueue' &&
        row.queue !== 'autoCancel'
      ) {
        continue;
      }
      if (row.queue === 'notification') {
        try {
          const notice = asNotice(row.payload);
          await this.notifications.createNotification(
            notice.userId,
            notice.type,
            {
              title: notice.title,
              body: notice.body,
            },
          );
          await this.markDelivered(row.id);
          recovered += 1;
        } catch (error: unknown) {
          await this.prisma.notificationOutbox.update({
            where: { id: row.id },
            data: { attempts: { increment: 1 }, lastError: messageOf(error) },
          });
        }
        continue;
      }
      const payload = asPayload(row.payload);
      const delay = Math.max(0, row.runAt.getTime() - Date.now());
      try {
        await this.queueFor(row.queue).add(
          row.jobName,
          payload,
          jobOptions(row.dedupeKey, delay),
        );
        await this.markDelivered(row.id);
        recovered += 1;
      } catch (error: unknown) {
        if (alreadyQueued(error)) {
          await this.markDelivered(row.id);
          recovered += 1;
          continue;
        }
        await this.prisma.notificationOutbox.update({
          where: { id: row.id },
          data: {
            attempts: { increment: 1 },
            lastError: messageOf(error),
          },
        });
      }
    }
    return recovered;
  }

  private async enqueue(
    queueName: 'reminderQueue' | 'autoCancel',
    jobName: string,
    payload: JobPayload,
    delay: number,
    dedupeKey: string,
  ): Promise<void> {
    const runAt = new Date(Date.now() + delay);
    await this.prisma.notificationOutbox.upsert({
      where: { dedupeKey },
      create: {
        dedupeKey,
        queue: queueName,
        jobName,
        payload,
        runAt,
      },
      update: {
        queue: queueName,
        jobName,
        payload,
        runAt,
        deliveredAt: null,
        lastError: null,
      },
    });
    try {
      await this.queueFor(queueName).add(
        jobName,
        payload,
        jobOptions(dedupeKey, delay),
      );
      await this.prisma.notificationOutbox.update({
        where: { dedupeKey },
        data: { deliveredAt: new Date(), lastError: null },
      });
    } catch (error: unknown) {
      if (alreadyQueued(error)) {
        await this.prisma.notificationOutbox.update({
          where: { dedupeKey },
          data: { deliveredAt: new Date(), lastError: null },
        });
        return;
      }
      await this.prisma.notificationOutbox.update({
        where: { dedupeKey },
        data: {
          attempts: { increment: 1 },
          lastError: messageOf(error),
        },
      });
    }
  }

  private async cancel(dedupeKey: string): Promise<void> {
    const row = await this.prisma.notificationOutbox.findUnique({
      where: { dedupeKey },
    });
    if (!row) return;
    try {
      await this.queueFor(row.queue).remove(dedupeKey);
    } catch (error: unknown) {
      this.logger.warn(`Could not remove ${dedupeKey}: ${messageOf(error)}`);
    }
    await this.prisma.notificationOutbox.update({
      where: { dedupeKey },
      data: { deliveredAt: new Date(), lastError: 'cancelled' },
    });
  }

  private queueFor(queueName: string): Queue {
    if (queueName === 'reminderQueue') return this.reminders;
    if (queueName === 'autoCancel') return this.autoCancel;
    throw new Error(`Unknown queue ${queueName}`);
  }

  private async markDelivered(id: string): Promise<void> {
    await this.prisma.notificationOutbox.update({
      where: { id },
      data: { deliveredAt: new Date(), lastError: null },
    });
  }
}

function jobOptions(jobId: string, delay: number): JobsOptions {
  return {
    jobId,
    delay,
    attempts: ATTEMPTS,
    backoff: { type: 'exponential', delay: 1_000 },
    removeOnComplete: 100,
  };
}

function asNotice(value: Prisma.JsonValue): {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
} {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Notification payload is invalid');
  }
  const userId = value.userId;
  const type = value.type;
  const title = value.title;
  const body = value.body;
  if (
    typeof userId !== 'string' ||
    typeof type !== 'string' ||
    typeof title !== 'string' ||
    typeof body !== 'string' ||
    !Object.values(NotificationType).includes(type as NotificationType)
  ) {
    throw new Error('Notification payload is invalid');
  }
  return { userId, type: type as NotificationType, title, body };
}

function asPayload(value: Prisma.JsonValue): JobPayload {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Notification job payload is invalid');
  }
  const appointmentId = value.appointmentId;
  const startAt = value.startAt;
  if (typeof appointmentId !== 'string' || typeof startAt !== 'string') {
    throw new Error('Notification job payload is invalid');
  }
  return { appointmentId, startAt };
}

function alreadyQueued(error: unknown): boolean {
  return messageOf(error).toLowerCase().includes('already exists');
}

function messageOf(error: unknown): string {
  if (error instanceof Error) {
    return redactMessage(error.message, 'Queue operation failed');
  }
  return 'Unknown queue error';
}
