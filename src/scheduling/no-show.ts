import { AppointmentStatus, Prisma } from 'generated/prisma';
import { shieldsNoShow } from 'src/reschedule/request-rules';
import { PrismaService } from 'src/prisma/prisma.service';

const BLOCKING: AppointmentStatus[] = [
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.CHECKED_IN,
];

export function blockingStatuses(): AppointmentStatus[] {
  return [...BLOCKING];
}

type NoShowDb = PrismaService | Prisma.TransactionClient;

export async function claimNoShow(
  db: NoShowDb,
  appointmentId: string,
  expectedStartAt?: string,
): Promise<{ changed: boolean; clientId: string | null }> {
  const appointment = await db.appointment.findUnique({
    where: { id: appointmentId },
    include: { checkins: true },
  });
  if (!appointment || appointment.status !== AppointmentStatus.CONFIRMED) {
    return { changed: false, clientId: appointment?.clientId ?? null };
  }
  if (appointment.checkins.length > 0) {
    return { changed: false, clientId: appointment.clientId };
  }
  if (
    expectedStartAt &&
    appointment.startAt.toISOString() !== expectedStartAt
  ) {
    return { changed: false, clientId: appointment.clientId };
  }
  const requests = await db.appointmentRescheduleRequest.findMany({
    where: { appointmentId },
    select: {
      delayMinutes: true,
      createdAt: true,
      respondedAt: true,
      expiresAt: true,
      status: true,
      originalStartAt: true,
    },
  });
  if (requests.some((request) => shieldsNoShow(request))) {
    return { changed: false, clientId: appointment.clientId };
  }
  const updated = await db.appointment.updateMany({
    where: { id: appointmentId, status: AppointmentStatus.CONFIRMED },
    data: { status: AppointmentStatus.NO_SHOW },
  });
  return { changed: updated.count === 1, clientId: appointment.clientId };
}
