import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Notification, NotificationType, Prisma } from 'generated/prisma';
import { PrismaService } from 'src/prisma/prisma.service';

export type NotificationContent = {
  title: string;
  body?: string;
  payload?: Prisma.InputJsonObject;
  appointmentId?: string;
  rescheduleRequestId?: string;
  dedupeKey?: string;
};

export type NotificationPage = {
  items: Notification[];
  unreadCount: number;
  nextCursor: string | null;
};

const PAGE_SIZE = 20;
const PAGE_MAX = 100;

@Injectable()
export class NotificationService {
  constructor(
    private prismaService: PrismaService,
    private eventMitter: EventEmitter2,
  ) {}

  async createNotification(
    userId: string,
    type: NotificationType,
    content: NotificationContent,
  ) {
    if (content.dedupeKey) {
      const existing = await this.prismaService.notification.findUnique({
        where: { dedupeKey: content.dedupeKey },
      });
      if (existing) return existing;
    }
    const extra = content.payload ?? {};
    const appointmentId =
      content.appointmentId ?? stringField(extra.appointmentId);
    const rescheduleRequestId =
      content.rescheduleRequestId ??
      stringField(extra.rescheduleRequestId) ??
      stringField(extra.requestId);
    const payload: Prisma.InputJsonObject = {
      title: content.title,
      ...(content.body === undefined ? {} : { body: content.body }),
      ...extra,
      eventType: type,
      occurredAt: new Date().toISOString(),
      ...(appointmentId ? { appointmentId } : {}),
      ...(rescheduleRequestId ? { rescheduleRequestId } : {}),
    };
    try {
      const notifi = await this.prismaService.notification.create({
        data: {
          userId,
          type,
          title: content.title,
          body: content.body ?? null,
          payload,
          dedupeKey: content.dedupeKey ?? null,
        },
      });
      this.eventMitter.emit('notification.created', notifi);
      return notifi;
    } catch (error: unknown) {
      if (content.dedupeKey && isUniqueConflict(error)) {
        return this.prismaService.notification.findUniqueOrThrow({
          where: { dedupeKey: content.dedupeKey },
        });
      }
      throw error;
    }
  }

  async listForUser(
    userId: string,
    query: { cursor?: string; limit?: string; unread?: string },
  ): Promise<NotificationPage> {
    const limit = pageLimit(query.limit);
    const cursor = query.cursor
      ? await this.prismaService.notification.findFirst({
          where: { id: query.cursor, userId },
          select: { id: true, createdAt: true },
        })
      : null;
    if (query.cursor && !cursor) {
      throw new NotFoundException('Notification cursor not found');
    }
    const unreadOnly = query.unread === 'true' || query.unread === '1';
    const items = await this.prismaService.notification.findMany({
      where: {
        userId,
        ...(unreadOnly ? { isRead: false } : {}),
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = items.slice(0, limit);
    const unreadCount = await this.unreadCount(userId);
    return {
      items: page,
      unreadCount,
      nextCursor:
        items.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  async listAll(query: {
    cursor?: string;
    limit?: string;
  }): Promise<NotificationPage> {
    const limit = pageLimit(query.limit);
    const cursor = query.cursor
      ? await this.prismaService.notification.findUnique({
          where: { id: query.cursor },
          select: { id: true, createdAt: true },
        })
      : null;
    if (query.cursor && !cursor) {
      throw new NotFoundException('Notification cursor not found');
    }
    const items = await this.prismaService.notification.findMany({
      where: cursor
        ? {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          }
        : undefined,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = items.slice(0, limit);
    return {
      items: page,
      unreadCount: await this.prismaService.notification.count({
        where: { isRead: false },
      }),
      nextCursor:
        items.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  async unreadCount(userId: string): Promise<number> {
    return this.prismaService.notification.count({
      where: { userId, isRead: false },
    });
  }

  async findByUser(
    caller: { id: string; role: string },
    userId: string,
    query: { cursor?: string; limit?: string; unread?: string },
  ): Promise<NotificationPage> {
    if (caller.role !== 'ADMIN' && caller.id !== userId) {
      throw new ForbiddenException('You can only read your own notifications');
    }
    return this.listForUser(userId, query);
  }

  async markRead(
    caller: { id: string; role: string },
    id: string,
  ): Promise<Notification> {
    const existing = await this.prismaService.notification.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Notification not found');
    if (caller.role !== 'ADMIN' && existing.userId !== caller.id) {
      throw new ForbiddenException(
        'You can only update your own notifications',
      );
    }
    const readAt = existing.readAt ?? new Date();
    const updated = await this.prismaService.notification.update({
      where: { id },
      data: { isRead: true, readAt },
    });
    this.eventMitter.emit('notification.read', {
      userId: updated.userId,
      ids: [updated.id],
      readAt: readAt.toISOString(),
      all: false,
    });
    return updated;
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const readAt = new Date();
    const result = await this.prismaService.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt },
    });
    this.eventMitter.emit('notification.read', {
      userId,
      ids: [],
      readAt: readAt.toISOString(),
      all: true,
    });
    return { updated: result.count };
  }

  async removeOwn(
    caller: { id: string; role: string },
    id: string,
  ): Promise<{ id: string }> {
    const existing = await this.prismaService.notification.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Notification not found');
    if (caller.role !== 'ADMIN' && existing.userId !== caller.id) {
      throw new ForbiddenException(
        'You can only delete your own notifications',
      );
    }
    await this.prismaService.notification.delete({ where: { id } });
    return { id };
  }
}

function pageLimit(raw: string | undefined): number {
  if (!raw) return PAGE_SIZE;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return PAGE_SIZE;
  return Math.min(parsed, PAGE_MAX);
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: string }).code === 'P2002'
  );
}
