import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
} from '@nestjs/websockets';
import { Server } from 'socket.io';
import { OnEvent } from '@nestjs/event-emitter';
import { Notification } from 'generated/prisma';

function socketOrigins(): string[] | false {
  const origins = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item !== '*');
  return origins.length > 0 ? origins : false;
}

@WebSocketGateway({
  cors: { origin: socketOrigins() },
})
export class NotificationGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  handleConnection() {
    return undefined;
  }

  // 🔥 Auto-listens when service emits 'notification.created'
  @OnEvent('notification.created')
  handleNotificationCreated(notification: Notification) {
    this.server.emit(`notification:${notification.userId}`, notification);
  }

  // Optionally emit manually (still supported)
  emitNotification(userId: string, notification: Notification) {
    this.server.to(userId).emit('notification', notification);
  }
}
