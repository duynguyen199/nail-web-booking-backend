import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { OnEvent } from '@nestjs/event-emitter';
import { Notification } from 'generated/prisma';

@WebSocketGateway({
  cors: { origin: '*' },
})
export class NotificationGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  handleConnection(client: Socket) {
    console.log('🔗 Client connected:', client.id);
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
