import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { NotificationGateway, userRoom } from './notification.gateway';
import { PrismaService } from 'src/prisma/prisma.service';

describe('NotificationGateway', () => {
  const jwt = { verify: jest.fn() };
  const prisma = {
    user: { findUnique: jest.fn() },
    refreshSession: { count: jest.fn() },
  };
  let gateway: NotificationGateway;

  beforeEach(async () => {
    process.env.JWT_SECRET = 'notification-gateway-secret';
    jwt.verify.mockReset();
    prisma.user.findUnique.mockReset();
    prisma.refreshSession.count.mockReset();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationGateway,
        { provide: JwtService, useValue: jwt },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    gateway = module.get<NotificationGateway>(NotificationGateway);
  });

  it('joins only the authenticated user room', async () => {
    jwt.verify.mockReturnValue({ sub: 'user-1', purpose: 'access' });
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      accountStatus: 'ACTIVE',
      emailVerifiedAt: new Date(),
    });
    prisma.refreshSession.count.mockResolvedValue(1);
    const client = socket('token-1');
    await gateway.handleConnection(client as never);
    expect(client.join).toHaveBeenCalledWith(userRoom('user-1'));
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('disconnects a socket with no token or no live session', async () => {
    const missing = socket();
    await gateway.handleConnection(missing as never);
    expect(missing.disconnect).toHaveBeenCalledWith(true);

    jwt.verify.mockReturnValue({ sub: 'user-1' });
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      accountStatus: 'ACTIVE',
      emailVerifiedAt: new Date(),
    });
    prisma.refreshSession.count.mockResolvedValue(0);
    const loggedOut = socket('token-1');
    await gateway.handleConnection(loggedOut as never);
    expect(loggedOut.disconnect).toHaveBeenCalledWith(true);
    expect(loggedOut.join).not.toHaveBeenCalled();
  });

  it('emits a notification only to that user room', () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    gateway.server = { to } as never;
    gateway.handleNotificationCreated({
      id: 'n1',
      userId: 'user-1',
      type: 'GENERAL',
      title: 'Hello',
      body: null,
      isRead: false,
      payload: null,
      createdAt: new Date(),
      readAt: null,
      dedupeKey: null,
    });
    expect(to).toHaveBeenCalledWith(userRoom('user-1'));
    expect(to).not.toHaveBeenCalledWith(userRoom('user-2'));
    expect(emit).toHaveBeenCalledWith(
      'notification:user-1',
      expect.objectContaining({ id: 'n1' }),
    );
  });
});

function socket(token?: string) {
  return {
    handshake: {
      auth: token ? { token } : {},
      headers: {},
    },
    data: {} as { userId?: string },
    join: jest.fn(),
    disconnect: jest.fn(),
  };
}
