import {
  NotificationType,
  Prisma,
  RescheduleRequestStatus,
} from 'generated/prisma';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';

type ExpireDb = PrismaService | Prisma.TransactionClient;

export type ExpiredRequest = {
  id: string;
  appointmentId: string;
  technicianId: string;
  clientId: string;
  delayMinutes: number;
  createdAt: Date;
  expiresAt: Date;
  originalStartAt: Date;
};

const EXTERNAL_CHANNELS = ['email', 'sms', 'push'] as const;

export async function claimExpiredRequests(
  db: ExpireDb,
  now: Date,
): Promise<ExpiredRequest[]> {
  const due = await db.appointmentRescheduleRequest.findMany({
    where: {
      status: RescheduleRequestStatus.PENDING,
      expiresAt: { lte: now },
    },
    select: {
      id: true,
      appointmentId: true,
      technicianId: true,
      clientId: true,
      delayMinutes: true,
      createdAt: true,
      expiresAt: true,
      originalStartAt: true,
    },
    take: 100,
    orderBy: { expiresAt: 'asc' },
  });
  const expired: ExpiredRequest[] = [];
  for (const row of due) {
    const updated = await db.appointmentRescheduleRequest.updateMany({
      where: {
        id: row.id,
        status: RescheduleRequestStatus.PENDING,
        expiresAt: { lte: now },
      },
      data: {
        status: RescheduleRequestStatus.EXPIRED,
        respondedAt: now,
      },
    });
    if (updated.count === 1) expired.push(row);
  }
  return expired;
}

export async function stageExternalNotice(
  db: ExpireDb,
  event: string,
  request: {
    id: string;
    appointmentId: string;
    technicianId: string;
    clientId: string;
  },
): Promise<void> {
  for (const channel of EXTERNAL_CHANNELS) {
    await db.notificationOutbox
      .create({
        data: {
          dedupeKey: `external:${channel}:${event}:${request.id}`,
          queue: 'external-notification',
          jobName: event,
          payload: {
            channel,
            event,
            requestId: request.id,
            appointmentId: request.appointmentId,
            technicianId: request.technicianId,
            clientId: request.clientId,
            send: false,
          },
          runAt: new Date(),
        },
      })
      .catch((error: unknown) => {
        if (!isUniqueConflict(error)) throw error;
      });
  }
}

export async function publishExpiredRequests(
  db: PrismaService,
  notifications: NotificationService,
  now = new Date(),
): Promise<ExpiredRequest[]> {
  const expired = await claimExpiredRequests(db, now);
  for (const row of expired) {
    await db.adminAuditLog.create({
      data: {
        actorId: null,
        recordedActorId: '',
        action: 'RESCHEDULE_EXPIRED',
        targetType: 'AppointmentRescheduleRequest',
        targetId: row.id,
        targetUserId: row.clientId,
        metadata: { appointmentId: row.appointmentId },
      },
    });
    await notifyQuiet(
      notifications,
      row.clientId,
      NotificationType.APPOINTMENT_RESCHEDULE_EXPIRED,
      {
        title: 'Reschedule request expired',
        body: 'The proposed time expired. Your original appointment is unchanged.',
        payload: { requestId: row.id, appointmentId: row.appointmentId },
      },
    );
    await notifyQuiet(
      notifications,
      row.technicianId,
      NotificationType.APPOINTMENT_RESCHEDULE_EXPIRED,
      {
        title: 'Reschedule request expired',
        body: 'The client did not answer before the request expired. The original appointment is unchanged.',
        payload: { requestId: row.id, appointmentId: row.appointmentId },
      },
    );
    await stageExternalNotice(db, 'reschedule.expired', row);
  }
  return expired;
}

export async function hasAcknowledgedDelay(
  db: ExpireDb,
  appointmentId: string,
  now = new Date(),
): Promise<boolean> {
  const pending = await db.appointmentRescheduleRequest.findFirst({
    where: {
      appointmentId,
      status: RescheduleRequestStatus.PENDING,
      expiresAt: { gt: now },
    },
    select: { id: true },
  });
  return pending !== null;
}

async function notifyQuiet(
  notifications: NotificationService,
  userId: string,
  type: NotificationType,
  content: { title: string; body: string; payload: Prisma.InputJsonObject },
): Promise<void> {
  try {
    await notifications.createNotification(userId, type, content);
  } catch {
    return;
  }
}

function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}
