import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaClient } from 'generated/prisma';
import { Queue } from 'bullmq';
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import IORedis from 'ioredis';
import { tmpdir } from 'os';
import { join } from 'path';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';
import { bullJobId, JobDispatch } from './job-dispatch';

const DATABASE_NAME = 'nail_test_phase13_redis';
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa15';

type RedisHandle = {
  url: string;
  process: ChildProcess | null;
};

describe('outbox recovery on an isolated Redis', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let redis: RedisHandle;
  let prisma: PrismaClient;
  let notifications: NotificationService;

  beforeAll(async () => {
    const databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    redis = await openRedis();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    notifications = new NotificationService(
      prisma as unknown as PrismaService,
      new EventEmitter2(),
    );
    await prisma.user.create({
      data: {
        id: USER_ID,
        username: 'redis_phase13',
        password: 'hash',
        email: 'redis_phase13@example.com',
        phoneNumber: '+12025550136',
        role: 'CLIENT',
        emailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
        accountStatus: 'ACTIVE',
      },
    });
  }, 120000);

  afterAll(async () => {
    await prisma?.$disconnect();
    stopOwnedRedis(redis);
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    dropDisposableDatabase(DATABASE_NAME);
  });

  it('recovers after a disconnect, a restart, and two concurrent workers', async () => {
    const prefix = `phase13-redis-${process.pid}`;
    const live = new IORedis(redis.url, { maxRetriesPerRequest: null });
    live.on('error', () => undefined);
    const reminders = new Queue('reminderQueue', { connection: live, prefix });
    const cancellations = new Queue('autoCancel', { connection: live, prefix });
    reminders.on('error', () => undefined);
    cancellations.on('error', () => undefined);
    await reminders.waitUntilReady();
    await cancellations.waitUntilReady();

    const appointmentId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee15';
    const start = new Date('2027-09-02T15:00:00.000Z');
    const dead = new IORedis(redis.url, { maxRetriesPerRequest: null });
    const deadReminders = new Queue('reminderQueue', {
      connection: dead,
      prefix: `${prefix}-dead`,
    });
    const deadCancel = new Queue('autoCancel', {
      connection: dead,
      prefix: `${prefix}-dead`,
    });
    deadReminders.on('error', () => undefined);
    deadCancel.on('error', () => undefined);
    await deadReminders.waitUntilReady();
    await deadCancel.waitUntilReady();
    dead.disconnect();

    const interrupted = new JobDispatch(
      prisma as unknown as PrismaService,
      notifications,
      deadReminders,
      deadCancel,
    );
    await interrupted.scheduleAppointment(appointmentId, start);
    const pending = await prisma.notificationOutbox.findMany({
      where: {
        dedupeKey: {
          in: [
            `reminder:${appointmentId}:${start.toISOString()}`,
            `auto-cancel:${appointmentId}:${start.toISOString()}`,
          ],
        },
      },
    });
    expect(pending).toHaveLength(2);
    expect(pending.every((row) => row.deliveredAt === null)).toBe(true);

    const restarted = new JobDispatch(
      prisma as unknown as PrismaService,
      notifications,
      reminders,
      cancellations,
    );
    expect(await restarted.recover()).toBe(2);
    expect(
      await reminders.getJob(
        bullJobId(`reminder:${appointmentId}:${start.toISOString()}`),
      ),
    ).toBeTruthy();

    await prisma.notificationOutbox.createMany({
      data: Array.from({ length: 40 }, (_value, index) => ({
        dedupeKey: `phase13-redis-notice-${index}`,
        queue: 'notification',
        jobName: 'createNotification',
        payload: {
          userId: USER_ID,
          type: 'GENERAL',
          title: `Redis notice ${index}`,
          body: 'Recovered',
        },
        runAt: new Date(),
      })),
    });
    const first = new JobDispatch(
      prisma as unknown as PrismaService,
      notifications,
      reminders,
      cancellations,
    );
    const second = new JobDispatch(
      prisma as unknown as PrismaService,
      notifications,
      reminders,
      cancellations,
    );
    const [left, right] = await Promise.all([
      first.recover(),
      second.recover(),
    ]);
    expect(left + right).toBe(40);
    expect(
      await prisma.notification.count({
        where: { userId: USER_ID, title: { startsWith: 'Redis notice ' } },
      }),
    ).toBe(40);

    const watching = new JobDispatch(
      prisma as unknown as PrismaService,
      notifications,
      reminders,
      cancellations,
    );
    await watching.onModuleInit();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await prisma.notificationOutbox.create({
      data: {
        dedupeKey: 'phase13-redis-reconnect',
        queue: 'notification',
        jobName: 'createNotification',
        payload: {
          userId: USER_ID,
          type: 'GENERAL',
          title: 'Reconnect notice',
          body: 'Recovered after Redis came back',
        },
        runAt: new Date(),
      },
    });
    await dropAndRestoreRedis(live);
    await waitFor(async () => {
      const row = await prisma.notificationOutbox.findUnique({
        where: { dedupeKey: 'phase13-redis-reconnect' },
      });
      return row?.deliveredAt != null;
    });
    expect(
      await prisma.notification.count({
        where: { dedupeKey: 'phase13-redis-reconnect' },
      }),
    ).toBe(1);

    watching.onModuleDestroy();
    await reminders.obliterate({ force: true });
    await cancellations.obliterate({ force: true });
    await reminders.close();
    await cancellations.close();
    await deadReminders.close();
    await deadCancel.close();
    dead.disconnect();
    live.disconnect();
  }, 60000);

  async function dropAndRestoreRedis(live: IORedis): Promise<void> {
    if (redis.process) {
      stopOwnedRedis(redis);
      await waitFor(async () => !(await redisAnswers(redis.url)));
      redis = await startIsolatedRedis();
      await waitFor(() => redisAnswers(redis.url));
      if (live.status !== 'ready') {
        await live.connect();
      }
      return;
    }
    await disconnectClient(live);
    await live.connect();
  }
});

async function openRedis(): Promise<RedisHandle> {
  if (hasRedisServer()) return startIsolatedRedis();
  const base = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
  const url = withDatabase(base, 15);
  await waitFor(() => redisAnswers(url));
  return { url, process: null };
}

function hasRedisServer(): boolean {
  const probe = spawnSync('redis-server', ['--version'], { encoding: 'utf8' });
  return probe.status === 0;
}

async function startIsolatedRedis(): Promise<RedisHandle> {
  const directory = mkdtempSync(join(tmpdir(), 'nail-redis-'));
  const port = await freePort();
  const child = spawn(
    'redis-server',
    [
      '--port',
      String(port),
      '--bind',
      '127.0.0.1',
      '--save',
      '',
      '--appendonly',
      'no',
      '--dir',
      directory,
    ],
    { stdio: 'ignore' },
  );
  const url = `redis://127.0.0.1:${port}`;
  await waitFor(() => redisAnswers(url));
  return { url, process: child };
}

function stopOwnedRedis(handle: RedisHandle | undefined): void {
  if (handle?.process?.pid) handle.process.kill('SIGTERM');
}

async function freePort(): Promise<number> {
  for (let port = 6389; port < 6400; port += 1) {
    if (!(await redisAnswers(`redis://127.0.0.1:${port}`))) return port;
  }
  throw new Error('No free Redis port');
}

function withDatabase(url: string, database: number): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

async function redisAnswers(url: string): Promise<boolean> {
  const probe = new IORedis(url, {
    maxRetriesPerRequest: 1,
    lazyConnect: true,
    enableOfflineQueue: false,
  });
  try {
    await probe.connect();
    return (await probe.ping()) === 'PONG';
  } catch {
    return false;
  } finally {
    probe.disconnect();
  }
}

async function disconnectClient(client: IORedis): Promise<void> {
  if (client.status === 'end') return;
  await new Promise<void>((resolve) => {
    client.once('end', () => resolve());
    client.disconnect();
  });
}

async function waitFor(check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for Redis recovery');
}
