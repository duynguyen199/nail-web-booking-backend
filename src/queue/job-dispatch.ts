import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { JobsOptions, Queue } from 'bullmq';
import { NotificationType, Prisma } from 'generated/prisma';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { redactMessage } from 'src/config/redact';
import { readSchedulingPolicy } from 'src/scheduling/policy';

const ATTEMPTS = 5;
const RECOVERY_BATCH = 50;
const RECOVERY_BATCHES = 20;
const SUPPORTED_QUEUES = [
  'notification',
  'reminderQueue',
  'autoCancel',
] as const;

type SupportedQueue = (typeof SUPPORTED_QUEUES)[number];

type JobPayload = {
  appointmentId: string;
  startAt: string;
};

type OutboxRow = {
  id: string;
  dedupeKey: string;
  queue: string;
  jobName: string;
  payload: Prisma.JsonValue;
  runAt: Date;
  attempts: number;
};

/**
 * BullMQ custom ids may not contain a colon. The database keeps the readable
 * dedupe key, including keys already stored for appointments, and this form
 * is what Redis receives.
 */
export function bullJobId(dedupeKey: string): string {
  return dedupeKey.replaceAll(':', '-');
}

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
    let recovered = 0;
    let cursor: { runAt: Date; id: string } | null = null;
    for (let batch = 0; batch < RECOVERY_BATCHES; batch += 1) {
      const pending: OutboxRow[] =
        await this.prisma.notificationOutbox.findMany({
          where: {
            deliveredAt: null,
            attempts: { lt: ATTEMPTS },
            queue: { in: [...SUPPORTED_QUEUES] },
            ...(cursor
              ? {
                  OR: [
                    { runAt: { gt: cursor.runAt } },
                    { runAt: cursor.runAt, id: { gt: cursor.id } },
                  ],
                }
              : {}),
          },
          orderBy: [{ runAt: 'asc' }, { id: 'asc' }],
          take: RECOVERY_BATCH,
        });
      if (pending.length === 0) break;
      for (const row of pending) {
        if (await this.deliverPending(row)) recovered += 1;
      }
      const last = pending[pending.length - 1];
      cursor = { runAt: last.runAt, id: last.id };
      if (pending.length < RECOVERY_BATCH) break;
    }
    return recovered;
  }

  private async deliverPending(row: OutboxRow): Promise<boolean> {
    const claimed = await this.prisma.notificationOutbox.updateMany({
      where: { id: row.id, deliveredAt: null, attempts: row.attempts },
      data: { attempts: { increment: 1 } },
    });
    if (claimed.count !== 1) return false;
    try {
      if (row.queue === 'notification') {
        const notice = asNotice(row.payload);
        await this.notifications.createNotification(
          notice.userId,
          notice.type,
          {
            title: notice.title,
            body: notice.body,
          },
        );
      } else {
        await this.queueFor(row.queue).add(
          row.jobName,
          asPayload(row.payload),
          jobOptions(
            bullJobId(row.dedupeKey),
            Math.max(0, row.runAt.getTime() - Date.now()),
          ),
        );
      }
      await this.markDelivered(row.id);
      return true;
    } catch (error: unknown) {
      if (row.queue !== 'notification' && alreadyQueued(error)) {
        await this.markDelivered(row.id);
        return true;
      }
      await this.prisma.notificationOutbox.update({
        where: { id: row.id },
        data: { lastError: messageOf(error) },
      });
      return false;
    }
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
        jobOptions(bullJobId(dedupeKey), delay),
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
    if (!row || !isSupportedQueue(row.queue)) return;
    await this.removeQueued(row.queue, dedupeKey);
    await this.prisma.notificationOutbox.update({
      where: { dedupeKey },
      data: { deliveredAt: new Date(), lastError: 'cancelled' },
    });
  }

  private async removeQueued(
    queueName: SupportedQueue,
    dedupeKey: string,
  ): Promise<void> {
    const queue = this.queueFor(queueName);
    const safeId = bullJobId(dedupeKey);
    try {
      await queue.remove(safeId);
    } catch (error: unknown) {
      this.logger.warn(`Could not remove ${safeId}: ${messageOf(error)}`);
    }
    if (safeId === dedupeKey) return;
    try {
      await queue.remove(dedupeKey);
    } catch (error: unknown) {
      this.logger.warn(
        `Could not remove a previously stored job: ${messageOf(error)}`,
      );
    }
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

function isSupportedQueue(queueName: string): queueName is SupportedQueue {
  return (SUPPORTED_QUEUES as readonly string[]).includes(queueName);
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
