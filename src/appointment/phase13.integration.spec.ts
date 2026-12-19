import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import request from 'supertest';
import { AuthModule } from 'src/auth/auth.module';
import { AppointmentController } from 'src/appointment/appointment.controller';
import { AppointmentService } from 'src/appointment/appointment.service';
import { ImageService } from 'src/images/image.service';
import { PrismaImageStore } from 'src/images/prisma-image.store';
import type { S3ImageStorage } from 'src/images/image.storage';
import { NotificationModule } from 'src/notification/notification.module';
import { PrismaModule } from 'src/prisma/prisma.module';
import { PrismaService } from 'src/prisma/prisma.service';
import { JobDispatch } from 'src/queue/job-dispatch';
import { OutboxController } from 'src/queue/outbox.controller';
import { RescheduleController } from 'src/reschedule/reschedule.controller';
import { RescheduleService } from 'src/reschedule/reschedule.service';
import { RequestRateLimiter } from 'src/auth/rate-limit';
import { SchedulingModule } from 'src/scheduling/scheduling.module';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const DATABASE_NAME = 'nail_test_phase13';
const CLIENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13';
const OTHER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa14';
const TECH_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb13';
const OTHER_TECH_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb14';
const ADMIN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccc13';
const SERVICE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddd13';

class FakeQueue {
  adds: { name: string; data: unknown; opts: { jobId?: string } }[] = [];

  add(
    name: string,
    data: unknown,
    opts: { jobId?: string },
  ): Promise<{ id?: string }> {
    if (this.adds.some((entry) => entry.opts.jobId === opts.jobId)) {
      return Promise.reject(new Error('Job already exists'));
    }
    this.adds.push({ name, data, opts });
    return Promise.resolve({ id: opts.jobId });
  }

  remove(): Promise<number> {
    return Promise.resolve(1);
  }
}

describe('phase 13 stabilization', () => {
  const reminders = new FakeQueue();
  const cancellations = new FakeQueue();
  let app: INestApplication;
  let databaseUrl = '';
  let clientToken = '';
  let otherToken = '';
  let techToken = '';
  let otherTechToken = '';
  let adminToken = '';
  let offeringId = '';
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = 'phase13-stabilization-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.CHECKIN_EARLY_MINUTES = '30';
    process.env.LATE_THRESHOLD_MIN = '10';
    process.env.CANCELLATION_NOTICE_HOURS = '24';
    process.env.RESCHEDULE_NOTICE_HOURS = '24';
    process.env.DELAY_WAIVER_MINUTES = '10';
    process.env.RESCHEDULE_LIMIT = '3';
    process.env.RESCHEDULE_REQUEST_HOURS = '24';
    process.env.RESCHEDULE_RATE_MAX = '1000';
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, AuthModule, NotificationModule, SchedulingModule],
      controllers: [
        AppointmentController,
        RescheduleController,
        OutboxController,
      ],
      providers: [
        AppointmentService,
        RescheduleService,
        RequestRateLimiter,
        JobDispatch,
        { provide: getQueueToken('reminderQueue'), useValue: reminders },
        { provide: getQueueToken('autoCancel'), useValue: cancellations },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();

    const verified = new Date('2026-12-01T00:00:00.000Z');
    await prisma().user.createMany({
      data: [
        person(CLIENT_ID, 'client_phase13', 'CLIENT', '+12025550131', verified),
        person(OTHER_ID, 'other_phase13', 'CLIENT', '+12025550132', verified),
        {
          ...person(
            TECH_ID,
            'tech_phase13',
            'NAIL_TECH',
            '+12025550133',
            verified,
          ),
          technicianStatus: 'APPROVED',
        },
        {
          ...person(
            OTHER_TECH_ID,
            'other_tech_phase13',
            'NAIL_TECH',
            '+12025550134',
            verified,
          ),
          technicianStatus: 'APPROVED',
        },
        person(ADMIN_ID, 'admin_phase13', 'ADMIN', '+12025550135', verified),
      ],
    });
    await prisma().nailTechProfile.create({
      data: {
        userId: TECH_ID,
        yearOfExp: 3,
        bufferMinutes: 0,
        timeZone: 'America/New_York',
        workingHours: { start: '00:00', end: '23:59' },
      },
    });
    await prisma().service.create({
      data: {
        id: SERVICE_ID,
        name: 'Gel phase 13',
        description: 'Stabilization',
        durationMinutes: 30,
        price: 40,
        isActive: true,
      },
    });
    const offering = await prisma().technicianService.create({
      data: {
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        price: 90,
        durationMinutes: 30,
        isActive: true,
      },
    });
    offeringId = offering.id;
    const jwt = app.get(JwtService);
    clientToken = sign(jwt, CLIENT_ID, 'client_phase13', 'CLIENT');
    otherToken = sign(jwt, OTHER_ID, 'other_phase13', 'CLIENT');
    techToken = sign(jwt, TECH_ID, 'tech_phase13', 'NAIL_TECH');
    otherTechToken = sign(
      jwt,
      OTHER_TECH_ID,
      'other_tech_phase13',
      'NAIL_TECH',
    );
    adminToken = sign(jwt, ADMIN_ID, 'admin_phase13', 'ADMIN');
  }, 120000);

  afterAll(async () => {
    await app?.close();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    dropDisposableDatabase(DATABASE_NAME);
  });

  function server() {
    return app.getHttpServer() as Parameters<typeof request>[0];
  }

  function prisma() {
    return app.get(PrismaService);
  }

  it('keeps notification history private and synchronizes read state', async () => {
    const mine = await prisma().notification.create({
      data: {
        userId: CLIENT_ID,
        type: 'GENERAL',
        title: 'Yours',
        body: 'Private',
      },
    });
    await prisma().notification.create({
      data: {
        userId: OTHER_ID,
        type: 'GENERAL',
        title: 'Theirs',
        body: 'Private',
      },
    });
    const anonymous = await request(server()).get('/notification');
    expect(anonymous.status).toBe(401);
    const listed = await request(server())
      .get('/notification')
      .set('Authorization', `Bearer ${clientToken}`);
    expect(listed.status).toBe(200);
    const listedItems = notificationItems(listed.body);
    expect(listedItems.map((row) => row.id)).toContain(mine.id);
    expect(listedItems.some((row) => row.userId !== CLIENT_ID)).toBe(false);
    const foreign = await request(server())
      .get(`/notification/${OTHER_ID}`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(foreign.status).toBe(403);
    const adminList = await request(server())
      .get('/notification')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminList.status).toBe(200);
    const global = await request(server())
      .get('/notification/admin')
      .set('Authorization', `Bearer ${clientToken}`);
    expect(global.status).toBe(403);
    const adminGlobal = await request(server())
      .get('/notification/admin')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminGlobal.status).toBe(200);
    const created = await request(server())
      .post('/notification')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        userId: OTHER_ID,
        type: 'GENERAL',
        title: 'Nope',
        body: 'Nope',
      });
    expect(created.status).toBe(403);
    const stolen = await request(server())
      .patch(`/notification/${mine.id}/read`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(stolen.status).toBe(403);
    const read = await request(server())
      .patch(`/notification/${mine.id}/read`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(read.status).toBe(200);
    expect(recordBody(read.body).isRead).toBe(true);
    const count = await request(server())
      .get('/notification/unread-count')
      .set('Authorization', `Bearer ${clientToken}`);
    expect(recordBody(count.body).unreadCount).toBe(0);
    const removed = await request(server())
      .delete(`/notification/${mine.id}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(removed.status).toBe(403);
  });

  it('reports check-in eligibility at the window edges and rejects a second check-in', async () => {
    const start = new Date(Date.now() + 20 * 60_000);
    start.setUTCSeconds(0, 0);
    const visit = await confirmedVisit(start);
    const open = await request(server())
      .get(`/appointment/${visit}/eligibility`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(open.status).toBe(200);
    const openBody = recordBody(open.body);
    expect(openBody.canCheckIn).toBe(true);
    expect(openBody.technicianTimeZone).toBe('America/New_York');
    expect(openBody.serverTime).toBeTruthy();
    expect(openBody.checkInOpensAt).toBeTruthy();
    expect(openBody.checkInClosesAt).toBeTruthy();

    const future = await confirmedVisit(new Date(Date.now() + 3 * 60 * 60_000));
    const early = await request(server())
      .get(`/appointment/${future}/eligibility`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(recordBody(early.body).canCheckIn).toBe(false);
    expect(recordBody(early.body).checkInUnavailableReason).toBe(
      'Check-in is not open yet',
    );
    const tooSoon = await request(server())
      .post(`/appointment/${future}/checkin`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(tooSoon.status).toBe(400);

    const closed = await confirmedVisit(new Date(Date.now() - 20 * 60_000));
    const late = await request(server())
      .get(`/appointment/${closed}/eligibility`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(recordBody(late.body).canCheckIn).toBe(false);
    expect(recordBody(late.body).checkInUnavailableReason).toBe(
      'Check-in has closed',
    );

    const stranger = await request(server())
      .get(`/appointment/${visit}/eligibility`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(stranger.status).toBe(403);
    const otherTech = await request(server())
      .get(`/appointment/${visit}/eligibility`)
      .set('Authorization', `Bearer ${otherTechToken}`);
    expect(otherTech.status).toBe(403);

    const first = await request(server())
      .post(`/appointment/${visit}/checkin`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(first.status).toBe(201);
    const second = await request(server())
      .post(`/appointment/${visit}/checkin`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(second.status).toBe(409);
    const technician = await request(server())
      .post(`/appointment/${visit}/checkin`)
      .set('Authorization', `Bearer ${techToken}`);
    expect(technician.status).toBe(403);
  });

  it('returns the replacement appointment and blocks photos on a closed visit', async () => {
    const start = new Date('2027-11-03T15:00:00.000Z');
    const visit = await confirmedVisit(start);
    const proposed = new Date(start.getTime() + 30 * 60_000);
    const created = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        appointmentIds: [visit],
        delayMinutes: 30,
        reason: 'Running late',
      });
    expect(created.status).toBe(201);
    const requestId = textAt(rowsBody(created.body)[0], 'id');
    const accepted = await request(server())
      .post(`/appointment-reschedule/${requestId}/accept`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(accepted.status).toBe(201);
    const acceptedBody = recordBody(accepted.body);
    expect(acceptedBody.replacementAppointmentId).toBeTruthy();
    expect(acceptedBody.status).toBe('ACCEPTED');
    const successor = await prisma().appointment.findUniqueOrThrow({
      where: { id: textAt(acceptedBody, 'replacementAppointmentId') },
    });
    expect(successor.price).toBe(90);
    expect(successor.durationMinutes).toBe(30);
    expect(successor.status).toBe('CONFIRMED');
    expect(successor.startAt.toISOString()).toBe(proposed.toISOString());

    const images = new ImageService(
      new PrismaImageStore(prisma()),
      {} as S3ImageStorage,
    );
    await expect(
      images.uploadAppointmentReference(CLIENT_ID, visit, Buffer.from('nope')),
    ).rejects.toThrow(/earlier/);
    await prisma().appointment.update({
      where: { id: successor.id },
      data: { status: 'CANCELLED' },
    });
    await expect(
      images.uploadAppointmentReference(
        CLIENT_ID,
        successor.id,
        Buffer.from('nope'),
      ),
    ).rejects.toThrow(/cancelled/);
    await expect(
      images.listAppointmentReferences(OTHER_TECH_ID, successor.id),
    ).rejects.toThrow(/cannot view/);
  });

  it('drains a backlog over 1000 rows, dead-letters exhausted work, and replays it', async () => {
    const userId = CLIENT_ID;
    await prisma().notificationOutbox.createMany({
      data: Array.from({ length: 1001 }, (_value, index) => ({
        dedupeKey: `phase13-notice-${index}`,
        queue: 'notification',
        jobName: 'createNotification',
        payload: {
          userId,
          type: 'GENERAL',
          title: `Notice ${index}`,
          body: 'Recovered',
          appointmentId: 'appointment-phase13',
        },
        runAt: new Date(Date.now() - 1000),
      })),
    });
    const dispatch = app.get(JobDispatch);
    const [first, second] = await Promise.all([
      dispatch.recover(),
      dispatch.recover(),
    ]);
    expect(first + second).toBe(1001);
    const stored = await prisma().notification.count({
      where: { userId, title: { startsWith: 'Notice ' } },
    });
    expect(stored).toBe(1001);
    const again = await dispatch.recover();
    expect(again).toBe(0);
    const duplicate = await prisma().notification.count({
      where: { dedupeKey: 'phase13-notice-0' },
    });
    expect(duplicate).toBe(1);

    const exhausted = await prisma().notificationOutbox.create({
      data: {
        dedupeKey: 'phase13-exhausted',
        queue: 'notification',
        jobName: 'createNotification',
        payload: {
          userId,
          type: 'GENERAL',
          title: 'Replay me',
          body: 'Still important',
        },
        runAt: new Date(),
        attempts: 5,
      },
    });
    expect(await dispatch.recover()).toBe(0);
    const dead = await prisma().notificationOutbox.findUniqueOrThrow({
      where: { id: exhausted.id },
    });
    expect(dead.deliveredAt).toBeNull();
    expect(dead.deadLetteredAt).not.toBeNull();
    const denied = await request(server())
      .post(`/admin/notification-outbox/${exhausted.id}/replay`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(denied.status).toBe(403);
    const replayed = await request(server())
      .post(`/admin/notification-outbox/${exhausted.id}/replay`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(replayed.status).toBe(201);
    expect(
      await prisma().notification.count({
        where: { dedupeKey: 'phase13-exhausted' },
      }),
    ).toBe(1);

    const abandoned = await prisma().notificationOutbox.create({
      data: {
        dedupeKey: 'phase13-abandoned',
        queue: 'notification',
        jobName: 'createNotification',
        payload: {
          userId,
          type: 'GENERAL',
          title: 'Abandoned claim',
          body: 'Recovered after a crash',
        },
        runAt: new Date(),
        claimedAt: new Date(Date.now() - 2 * 60_000),
        claimToken: 'crashed-worker',
      },
    });
    expect(await dispatch.recover()).toBe(1);
    const recovered = await prisma().notificationOutbox.findUniqueOrThrow({
      where: { id: abandoned.id },
    });
    expect(recovered.deliveredAt).not.toBeNull();
  }, 60000);

  it('does not requeue a reminder for a cancelled appointment', async () => {
    reminders.adds.length = 0;
    const start = new Date('2027-11-02T16:00:00.000Z');
    const visit = await confirmedVisit(start);
    await prisma().appointment.update({
      where: { id: visit },
      data: { status: 'CANCELLED' },
    });
    await prisma().notificationOutbox.create({
      data: {
        dedupeKey: `reminder:${visit}:${start.toISOString()}`,
        queue: 'reminderQueue',
        jobName: 'sendReminder',
        payload: { appointmentId: visit, startAt: start.toISOString() },
        runAt: new Date(),
      },
    });
    expect(await app.get(JobDispatch).recover()).toBe(1);
    expect(reminders.adds).toHaveLength(0);
  });

  async function confirmedVisit(startAt: Date): Promise<string> {
    const row = await prisma().appointment.create({
      data: {
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        technicianServiceId: offeringId,
        serviceName: 'Gel phase 13',
        price: 90,
        durationMinutes: 30,
        currency: 'USD',
        bufferMinutes: 0,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        status: 'CONFIRMED',
      },
    });
    return row.id;
  }
});

function person(
  id: string,
  username: string,
  role: 'CLIENT' | 'NAIL_TECH' | 'ADMIN',
  phoneNumber: string,
  emailVerifiedAt: Date,
) {
  return {
    id,
    username,
    password: 'hash',
    email: `${username}@example.com`,
    phoneNumber,
    role,
    emailVerifiedAt,
    accountStatus: 'ACTIVE' as const,
  };
}

function recordBody(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error('Expected an object response');
  }
  return body as Record<string, unknown>;
}

function rowsBody(body: unknown): Record<string, unknown>[] {
  if (!Array.isArray(body)) throw new Error('Expected a list response');
  return body.map((row: unknown) => recordBody(row));
}

function notificationItems(body: unknown): { id: string; userId: string }[] {
  const items = recordBody(body).items;
  if (!Array.isArray(items)) throw new Error('Expected notification items');
  return items.map((row: unknown) => {
    const record = recordBody(row);
    return { id: textAt(record, 'id'), userId: textAt(record, 'userId') };
  });
}

function textAt(row: Record<string, unknown> | undefined, key: string): string {
  const value = row?.[key];
  if (typeof value !== 'string') throw new Error(`Expected ${key}`);
  return value;
}

function sign(
  jwt: JwtService,
  sub: string,
  username: string,
  role: 'CLIENT' | 'NAIL_TECH' | 'ADMIN',
) {
  return jwt.sign({ sub, username, role, purpose: 'access' });
}
