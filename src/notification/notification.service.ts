import { Injectable } from '@nestjs/common';
import { UpdateNotificationDto } from './dto/update-notification.dto';
import { PrismaService } from 'src/prisma/prisma.service';
import { NotificationType, Prisma } from 'generated/prisma';
import { EventEmitter2 } from '@nestjs/event-emitter';

type NotificationContent = {
  title: string;
  body?: string;
  payload?: Prisma.InputJsonObject;
};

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
    const payload: Prisma.InputJsonObject = {
      title: content.title,
      ...(content.body === undefined ? {} : { body: content.body }),
      ...(content.payload ?? {}),
    };
    const notifi = await this.prismaService.notification.create({
      data: {
        userId,
        type,
        title: content.title,
        body: content.body ?? null,
        payload,
      },
    });
    this.eventMitter.emit('notification.created', notifi);
    return notifi;
  }

  async findAll() {
    return await this.prismaService.notification.findMany({
      orderBy: { createdAt: 'asc' },
    });
  }

  async findByUser(userId: string) {
    return await this.prismaService.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async update(id: string, updateNotificationDto: UpdateNotificationDto) {
    return await this.prismaService.notification.update({
      where: { id },
      data: updateNotificationDto,
    });
  }

  remove(id: number) {
    return `This action removes a #${id} notification`;
  }
}
