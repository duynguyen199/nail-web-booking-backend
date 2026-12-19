import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { JobsOptions, Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { AppointmentStatus, NotificationType, Prisma } from 'generated/prisma';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { redactMessage } from 'src/config/redact';
import { readSchedulingPolicy } from 'src/scheduling/policy';

const ATTEMPTS = 5;
const RECOVERY_BATCH = 50;
/** One recovery pass can drain a backlog larger than 1,000 rows. */
const RECOVERY_BATCHES = 400;
const CLAIM_MS = 60_000;
const RECOVERY_INTERVAL_MS = 30_000;
const LOCK_KEY = 872013;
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
  claimedAt: Date | null;
};

/**
 * BullMQ custom ids may not contain a colon. The database keeps the readable
 * dedupe key, including keys already stored for appointments, and this form
 * is what Redis receives.
 */
export function bullJobId(dedupeKey: string): string {
  return dedupeKey.replaceAll(':', '-');
}

export function retryDelayMs(attempt: number): number {
  if (attempt <= 1) return 0;
  return Math.min(15 * 60_000, 1_000 * 2 ** (attempt - 2));
}

@Injectable()
export class JobDispatch implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobDispatch.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private recovering = false;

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
    void this.watch(this.reminders);
    void this.watch(this.autoCancel);
    if (process.env.NODE_ENV !== 'test') {
      this.startPeriodicRecovery();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  startPeriodicRecovery(intervalMs = RECOVERY_INTERVAL_MS): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.recover().catch((error: unknown) => {
        this.logger.warn(`Periodic recovery failed: ${messageOf(error)}`);
      });
    }, intervalMs);
    this.timer.unref?.();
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
    if (this.recovering) return 0;
    this.recovering = true;
    try {
      // Session locks follow a pooled connection. A transaction lock stays
      // held on one connection until this recovery pass finishes.
      return await this.prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<{ locked: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) AS locked
          `;
          if (rows[0]?.locked !== true) return 0;
          return await this.drain();
        },
        { maxWait: 5_000, timeout: 120_000 },
      );
    } finally {
      this.recovering = false;
    }
  }

  async listDeadLetters(): Promise<
    {
      id: string;
      dedupeKey: string;
      queue: string;
      attempts: number;
      lastError: string | null;
      deadLetteredAt: Date | null;
    }[]
  > {
    return this.prisma.notificationOutbox.findMany({
      where: {
        deliveredAt: null,
        deadLetteredAt: { not: null },
        queue: { in: [...SUPPORTED_QUEUES] },
      },
      orderBy: { deadLetteredAt: 'asc' },
      take: 100,
      select: {
        id: true,
        dedupeKey: true,
        queue: true,
        attempts: true,
        lastError: true,
        deadLetteredAt: true,
      },
    });
  }

  async replay(id: string): Promise<{ id: string; delivered: boolean }> {
    const row = await this.prisma.notificationOutbox.findUnique({
      where: { id },
    });
    if (!row || !isSupportedQueue(row.queue) || row.deliveredAt) {
      throw new Error('That outbox row cannot be replayed');
    }
    const reset = await this.prisma.notificationOutbox.update({
      where: { id },
      data: {
        attempts: 0,
        deadLetteredAt: null,
        claimedAt: null,
        claimToken: null,
        nextAttemptAt: null,
        lastError: null,
      },
    });
    const delivered = await this.deliverPending(reset);
    return { id, delivered };
  }

  private async drain(): Promise<number> {
    await this.deadLetterExhausted();
    let recovered = 0;
    let cursor: { runAt: Date; id: string } | null = null;
    const now = new Date();
    const expired = new Date(now.getTime() - CLAIM_MS);
    for (let batch = 0; batch < RECOVERY_BATCHES; batch += 1) {
      const pending: OutboxRow[] =
        await this.prisma.notificationOutbox.findMany({
          where: {
            deliveredAt: null,
            deadLetteredAt: null,
            attempts: { lt: ATTEMPTS },
            queue: { in: [...SUPPORTED_QUEUES] },
            AND: [
              {
                OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
              },
              {
                OR: [{ claimedAt: null }, { claimedAt: { lt: expired } }],
              },
            ],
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

  private async deadLetterExhausted(): Promise<void> {
    await this.prisma.notificationOutbox.updateMany({
      where: {
        deliveredAt: null,
        deadLetteredAt: null,
        attempts: { gte: ATTEMPTS },
        queue: { in: [...SUPPORTED_QUEUES] },
      },
      data: { deadLetteredAt: new Date() },
    });
  }

  private async deliverPending(row: OutboxRow): Promise<boolean> {
    const expired = new Date(Date.now() - CLAIM_MS);
    const token = randomUUID();
    const claimed = await this.prisma.notificationOutbox.updateMany({
      where: {
        id: row.id,
        deliveredAt: null,
        deadLetteredAt: null,
        attempts: row.attempts,
        OR: [{ claimedAt: null }, { claimedAt: { lt: expired } }],
      },
      data: { claimedAt: new Date(), claimToken: token },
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
            appointmentId: notice.appointmentId,
            rescheduleRequestId: notice.rescheduleRequestId,
            dedupeKey: row.dedupeKey,
          },
        );
      } else {
        const payload = asPayload(row.payload);
        if (await this.isStale(payload)) {
          await this.finishClaim(row.id, token, 'stale');
          return true;
        }
        await this.queueFor(row.queue).add(
          row.jobName,
          payload,
          jobOptions(
            bullJobId(row.dedupeKey),
            Math.max(0, row.runAt.getTime() - Date.now()),
          ),
        );
      }
      await this.finishClaim(row.id, token, null);
      return true;
    } catch (error: unknown) {
      if (row.queue !== 'notification' && alreadyQueued(error)) {
        await this.finishClaim(row.id, token, null);
        return true;
      }
      await this.failClaim(row.id, token, row.attempts, messageOf(error));
      return false;
    }
  }

  private async isStale(payload: JobPayload): Promise<boolean> {
    const appointment = await this.prisma.appointment.findUnique({
      where: { id: payload.appointmentId },
      select: { status: true, startAt: true },
    });
    if (!appointment) return false;
    if (appointment.status !== AppointmentStatus.CONFIRMED) return true;
    return appointment.startAt.toISOString() !== payload.startAt;
  }

  private async finishClaim(
    id: string,
    token: string,
    lastError: string | null,
  ): Promise<void> {
    await this.prisma.notificationOutbox.updateMany({
      where: { id, claimToken: token },
      data: {
        deliveredAt: new Date(),
        claimedAt: null,
        claimToken: null,
        nextAttemptAt: null,
        lastError,
      },
    });
  }

  private async failClaim(
    id: string,
    token: string,
    attempts: number,
    lastError: string,
  ): Promise<void> {
    const nextAttempts = attempts + 1;
    await this.prisma.notificationOutbox.updateMany({
      where: { id, claimToken: token },
      data: {
        attempts: nextAttempts,
        claimedAt: null,
        claimToken: null,
        lastError,
        nextAttemptAt: new Date(Date.now() + retryDelayMs(nextAttempts)),
        ...(nextAttempts >= ATTEMPTS ? { deadLetteredAt: new Date() } : {}),
      },
    });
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
        deadLetteredAt: null,
        claimedAt: null,
        claimToken: null,
        nextAttemptAt: null,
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
      const row = await this.prisma.notificationOutbox.findUnique({
        where: { dedupeKey },
      });
      const attempts = (row?.attempts ?? 0) + 1;
      await this.prisma.notificationOutbox.update({
        where: { dedupeKey },
        data: {
          attempts,
          lastError: messageOf(error),
          nextAttemptAt: new Date(Date.now() + retryDelayMs(attempts)),
          ...(attempts >= ATTEMPTS ? { deadLetteredAt: new Date() } : {}),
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

  private async watch(queue: Queue): Promise<void> {
    const client = (
      queue as Queue & {
        client?: Promise<{
          on: (event: string, listener: () => void) => void;
        }>;
      }
    ).client;
    if (client === undefined) return;
    try {
      const connection = await client;
      connection.on('ready', () => {
        void this.recover().catch((error: unknown) => {
          this.logger.warn(`Reconnect recovery failed: ${messageOf(error)}`);
        });
      });
    } catch (error: unknown) {
      this.logger.warn(`Queue reconnect watch skipped: ${messageOf(error)}`);
    }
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
  appointmentId?: string;
  rescheduleRequestId?: string;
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
  return {
    userId,
    type: type as NotificationType,
    title,
    body,
    ...(typeof value.appointmentId === 'string'
      ? { appointmentId: value.appointmentId }
      : {}),
    ...(typeof value.rescheduleRequestId === 'string'
      ? { rescheduleRequestId: value.rescheduleRequestId }
      : {}),
  };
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
