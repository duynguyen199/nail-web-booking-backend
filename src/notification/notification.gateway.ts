import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { OnEvent } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { Notification } from 'generated/prisma';
import { PrismaService } from 'src/prisma/prisma.service';
import { readAuthConfig } from 'src/auth/auth.config';
import type { JwtPayload } from 'src/auth/jwt.payload.interface';

function socketOrigins(): string[] | false {
  const origins = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item !== '*');
  return origins.length > 0 ? origins : false;
}

export function userRoom(userId: string): string {
  return `user:${userId}`;
}

@WebSocketGateway({
  cors: { origin: socketOrigins() },
})
export class NotificationGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const userId = await this.authorizedUser(client);
    if (!userId) {
      client.disconnect(true);
      return;
    }
    await client.join(userRoom(userId));
  }

  @OnEvent('notification.created')
  handleNotificationCreated(notification: Notification) {
    if (!this.server) return;
    const room = userRoom(notification.userId);
    this.server
      .to(room)
      .emit(`notification:${notification.userId}`, notification);
    this.server.to(room).emit('notification', notification);
  }

  @OnEvent('notification.read')
  handleNotificationRead(event: {
    userId: string;
    ids: string[];
    readAt: string;
    all: boolean;
  }) {
    if (!this.server) return;
    this.server.to(userRoom(event.userId)).emit('notification.read', event);
  }

  @OnEvent('auth.logout')
  handleLogout(event: { userId: string }) {
    if (!this.server) return;
    this.server.in(userRoom(event.userId)).disconnectSockets(true);
  }

  emitNotification(userId: string, notification: Notification) {
    if (!this.server) return;
    this.server.to(userRoom(userId)).emit('notification', notification);
  }

  private async authorizedUser(client: Socket): Promise<string | null> {
    const token = tokenFrom(client);
    if (!token) return null;
    try {
      const payload = this.jwt.verify<JwtPayload>(token, {
        secret: readAuthConfig().jwtSecret,
      });
      if (!payload?.sub || (payload.purpose && payload.purpose !== 'access')) {
        return null;
      }
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          accountStatus: true,
          emailVerifiedAt: true,
        },
      });
      if (
        !user ||
        user.accountStatus !== 'ACTIVE' ||
        user.emailVerifiedAt === null
      ) {
        return null;
      }
      const liveSession = await this.prisma.refreshSession.count({
        where: {
          userId: user.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (liveSession === 0) return null;
      return user.id;
    } catch {
      return null;
    }
  }
}

function tokenFrom(client: Socket): string | null {
  const auth = client.handshake.auth as { token?: unknown } | undefined;
  if (typeof auth?.token === 'string' && auth.token.length > 0) {
    return auth.token;
  }
  const header = client.handshake.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return null;
}
