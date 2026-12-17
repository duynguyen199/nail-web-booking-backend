import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { execFileSync } from 'child_process';
import request from 'supertest';
import { AuthModule } from 'src/auth/auth.module';
import { AppointmentController } from 'src/appointment/appointment.controller';
import { AppointmentService } from 'src/appointment/appointment.service';
import { NotificationModule } from 'src/notification/notification.module';
import { PrismaModule } from 'src/prisma/prisma.module';
import { PrismaService } from 'src/prisma/prisma.service';
import { JobDispatch } from 'src/queue/job-dispatch';
import { SchedulingModule } from 'src/scheduling/scheduling.module';
import { claimNoShow } from 'src/scheduling/no-show';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';
import { clock } from './request-rules';
import { RescheduleController } from './reschedule.controller';
import { RescheduleService } from './reschedule.service';
import { RequestRateLimiter } from 'src/auth/rate-limit';

const DATABASE_NAME = 'nail_test_reschedule_requests';
const CLIENT_A = '11111111-1111-4111-8111-111111111111';
const CLIENT_B = '11111111-1111-4111-8111-111111111112';
const TECH_ID = '22222222-2222-4222-8222-222222222222';
const SERVICE_ID = '33333333-3333-4333-8333-333333333333';

class FakeQueue {
  adds: { name: string; data: unknown }[] = [];
  removed: string[] = [];
  add(name: string, data: unknown): Promise<{ id: string }> {
    this.adds.push({ name, data });
    return Promise.resolve({ id: name });
  }
  remove(jobId: string): Promise<number> {
    this.removed.push(jobId);
    return Promise.resolve(1);
  }
}

describe('client-approved rescheduling', () => {
  const reminders = new FakeQueue();
  const cancellations = new FakeQueue();
  const realtime: { type?: string; userId?: string }[] = [];
  let app: INestApplication;
  let databaseUrl = '';
  let clientAToken = '';
  let clientBToken = '';
  let techToken = '';
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = 'reschedule-request-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.ADMIN_PROVISION_KEY = 'reschedule-provision-key';
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';
    process.env.CANCELLATION_NOTICE_HOURS = '8784';
    process.env.RESCHEDULE_NOTICE_HOURS = '0';
    process.env.RESCHEDULE_LIMIT = '3';
    process.env.RESCHEDULE_REQUEST_HOURS = '720';
    process.env.RESCHEDULE_RATE_MAX = '1000';
    process.env.DELAY_WAIVER_MINUTES = '10';
    process.env.CHECKIN_EARLY_MINUTES = '2880';
    process.env.DEFAULT_CURRENCY = 'USD';
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, AuthModule, NotificationModule, SchedulingModule],
      controllers: [AppointmentController, RescheduleController],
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
    app
      .get(EventEmitter2)
      .on(
        'notification.created',
        (event: { type?: string; userId?: string }) => {
          realtime.push({ type: event.type, userId: event.userId });
        },
      );

    const prisma = app.get(PrismaService);
    const verified = new Date('2026-12-01T00:00:00.000Z');
    await prisma.user.createMany({
      data: [
        {
          id: CLIENT_A,
          username: 'client_a',
          password: 'hash',
          email: 'client.a@example.com',
          phoneNumber: '+12025550121',
          role: 'CLIENT',
          emailVerifiedAt: verified,
          accountStatus: 'ACTIVE',
        },
        {
          id: CLIENT_B,
          username: 'client_b',
          password: 'hash',
          email: 'client.b@example.com',
          phoneNumber: '+12025550122',
          role: 'CLIENT',
          emailVerifiedAt: verified,
          accountStatus: 'ACTIVE',
        },
        {
          id: TECH_ID,
          username: 'tech_reschedule',
          password: 'hash',
          email: 'tech.reschedule@example.com',
          phoneNumber: '+12025550123',
          role: 'NAIL_TECH',
          emailVerifiedAt: verified,
          accountStatus: 'ACTIVE',
          technicianStatus: 'APPROVED',
        },
      ],
    });
    await prisma.nailTechProfile.create({
      data: {
        userId: TECH_ID,
        yearOfExp: 4,
        bufferMinutes: 15,
        timeZone: 'UTC',
        workingHours: {
          start: '09:00',
          end: '17:00',
          holidays: ['2027-06-22'],
        },
      },
    });
    await prisma.service.create({
      data: {
        id: SERVICE_ID,
        name: 'Gel manicure reschedule',
        description: 'Snapshot this price',
        durationMinutes: 30,
        price: 40,
        isActive: true,
      },
    });
    await prisma.technicianService.create({
      data: {
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        price: 90,
        durationMinutes: 60,
        isActive: true,
      },
    });
    const jwt = app.get(JwtService);
    clientAToken = jwt.sign({
      sub: CLIENT_A,
      username: 'client_a',
      role: 'CLIENT',
    });
    clientBToken = jwt.sign({
      sub: CLIENT_B,
      username: 'client_b',
      role: 'CLIENT',
    });
    techToken = jwt.sign({
      sub: TECH_ID,
      username: 'tech_reschedule',
      role: 'NAIL_TECH',
    });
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

  async function book(clientId: string, token: string, startAt: string) {
    const response = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${token}`)
      .send({ clientId, techId: TECH_ID, serviceId: SERVICE_ID, startAt });
    expect(response.status).toBe(201);
    const appointmentId = textAt(recordBody(response.body), 'id');
    const confirmed = await request(server())
      .patch(`/appointment/${appointmentId}/confirm`)
      .set('Authorization', `Bearer ${techToken}`)
      .send();
    expect(confirmed.status).toBe(200);
    return appointmentId;
  }

  it('keeps confirmed appointments in place until the client accepts', async () => {
    const first = await book(
      CLIENT_A,
      clientAToken,
      '2027-06-14T10:00:00.000Z',
    );
    const second = await book(
      CLIENT_B,
      clientBToken,
      '2027-06-14T13:00:00.000Z',
    );
    const direct = await request(server())
      .post(`/appointment/${first}/reschedule`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({ startAt: '2027-06-15T14:00:00.000Z' });
    expect(direct.status).toBe(400);

    const preview = await request(server())
      .post('/appointment-reschedule/preview')
      .set('Authorization', `Bearer ${techToken}`)
      .send({ delayMinutes: 30, appointmentIds: [first, second] });
    expect(preview.status).toBe(201);
    const previewRows = rowsBody(recordBody(preview.body).appointments);
    expect(previewRows).toHaveLength(2);
    expect(previewRows.every((row) => row.available === true)).toBe(true);

    const created = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 30,
        appointmentIds: [first, second],
        reason: 'Running 30 minutes late',
        personalizedMessage: 'I can still do your full service.',
      });
    expect(created.status).toBe(201);
    const createdRows = rowsBody(created.body);
    expect(createdRows).toHaveLength(2);
    const prisma = app.get(PrismaService);
    const untouched = await prisma.appointment.findMany({
      where: { id: { in: [first, second] } },
    });
    expect(untouched.map((row) => row.status)).toEqual([
      'CONFIRMED',
      'CONFIRMED',
    ]);
    expect(
      realtime.some(
        (event) => event.type === 'APPOINTMENT_RESCHEDULE_REQUESTED',
      ),
    ).toBe(true);

    const outsider = await request(server())
      .post(`/appointment-reschedule/${textAt(createdRows[0], 'id')}/accept`)
      .set('Authorization', `Bearer ${clientBToken}`)
      .send();
    expect(outsider.status).toBe(403);

    const accepted = await request(server())
      .post(`/appointment-reschedule/${textAt(createdRows[0], 'id')}/accept`)
      .set('Authorization', `Bearer ${clientAToken}`)
      .send();
    expect(accepted.status).toBe(201);
    expect(textAt(recordBody(accepted.body), 'status')).toBe('ACCEPTED');
    const again = await request(server())
      .post(`/appointment-reschedule/${textAt(createdRows[0], 'id')}/accept`)
      .set('Authorization', `Bearer ${clientAToken}`)
      .send();
    expect(again.status).toBe(409);
    const moved = await prisma.appointment.findFirst({
      where: { rescheduledFromId: first },
    });
    const original = await prisma.appointment.findUniqueOrThrow({
      where: { id: first },
    });
    expect(original.status).toBe('RESCHEDULED');
    expect(moved?.status).toBe('CONFIRMED');
    expect(moved?.price).toBe(90);
    expect(moved?.durationMinutes).toBe(60);
    expect(moved?.serviceName).toBe('Gel manicure reschedule');
    expect(moved?.startAt.toISOString()).toBe('2027-06-14T10:30:00.000Z');

    const declined = await request(server())
      .post(`/appointment-reschedule/${textAt(createdRows[1], 'id')}/decline`)
      .set('Authorization', `Bearer ${clientBToken}`)
      .send();
    expect(declined.status).toBe(201);
    const kept = await prisma.appointment.findUniqueOrThrow({
      where: { id: second },
    });
    expect(kept.status).toBe('CONFIRMED');
    expect(kept.startAt.toISOString()).toBe('2027-06-14T13:00:00.000Z');
    const responses = await request(server())
      .get('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`);
    expect(responses.status).toBe(200);
    expect(
      rowsBody(responses.body)
        .map((row) => textAt(row, 'status'))
        .sort(),
    ).toEqual(['ACCEPTED', 'DECLINED']);
  });

  it('rejects duplicate proposals, supersedes a different one, and withdraws', async () => {
    const id = await book(CLIENT_A, clientAToken, '2027-06-15T14:00:00.000Z');
    const first = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: id,
            proposedStartAt: '2027-06-15T15:00:00.000Z',
            reason: 'Can we move one hour later?',
          },
        ],
      });
    expect(first.status).toBe(201);
    const duplicate = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: id,
            proposedStartAt: '2027-06-15T15:00:00.000Z',
            reason: 'Can we move one hour later?',
          },
        ],
      });
    expect(duplicate.status).toBe(409);
    const next = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: id,
            proposedStartAt: '2027-06-16T14:00:00.000Z',
            reason: 'Tomorrow works better',
          },
        ],
      });
    expect(next.status).toBe(201);
    const rows = await app
      .get(PrismaService)
      .appointmentRescheduleRequest.findMany({
        where: { appointmentId: id },
        orderBy: { createdAt: 'asc' },
      });
    expect(rows.map((row) => row.status)).toEqual(['SUPERSEDED', 'PENDING']);
    const withdrawn = await request(server())
      .post(
        `/appointment-reschedule/${textAt(rowsBody(next.body)[0], 'id')}/withdraw`,
      )
      .set('Authorization', `Bearer ${techToken}`)
      .send();
    expect(withdrawn.status).toBe(201);
    expect(textAt(recordBody(withdrawn.body), 'status')).toBe('WITHDRAWN');
    const notice = await app.get(PrismaService).notification.findFirst({
      where: {
        userId: CLIENT_A,
        type: 'APPOINTMENT_RESCHEDULE_WITHDRAWN',
      },
    });
    expect(notice).not.toBeNull();
    const staged = await app.get(PrismaService).notificationOutbox.findMany({
      where: {
        queue: 'external-notification',
        jobName: 'reschedule.withdrawn',
      },
    });
    expect(
      staged.map((row) => (row.payload as { channel: string }).channel).sort(),
    ).toEqual(['email', 'push', 'sms']);
    expect(
      staged.every((row) => (row.payload as { send: boolean }).send === false),
    ).toBe(true);
    const still = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({ where: { id } });
    expect(still.status).toBe('CONFIRMED');
    expect(still.startAt.toISOString()).toBe('2027-06-15T14:00:00.000Z');
  });

  it('lets only one concurrent acceptance move the appointment', async () => {
    const id = await book(CLIENT_A, clientAToken, '2027-06-16T14:00:00.000Z');
    const created = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 15,
        appointmentIds: [id],
        reason: 'About 15 minutes behind',
      });
    expect(created.status).toBe(201);
    const requestId = textAt(rowsBody(created.body)[0], 'id');
    const [left, right] = await Promise.all([
      request(server())
        .post(`/appointment-reschedule/${requestId}/accept`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send(),
      request(server())
        .post(`/appointment-reschedule/${requestId}/accept`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send(),
    ]);
    expect([left.status, right.status].sort()).toEqual([201, 409]);
    const successors = await app.get(PrismaService).appointment.count({
      where: { rescheduledFromId: id },
    });
    expect(successors).toBe(1);
  });

  it('does not promise the same time to two clients', async () => {
    const first = await book(
      CLIENT_A,
      clientAToken,
      '2027-06-17T10:00:00.000Z',
    );
    const second = await book(
      CLIENT_B,
      clientBToken,
      '2027-06-17T12:00:00.000Z',
    );
    const created = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: first,
            proposedStartAt: '2027-06-17T15:00:00.000Z',
            reason: 'Later this afternoon',
          },
          {
            appointmentId: second,
            proposedStartAt: '2027-06-17T15:00:00.000Z',
            reason: 'Later this afternoon',
          },
        ],
      });
    expect(created.status).toBe(409);
    const pending = await app
      .get(PrismaService)
      .appointmentRescheduleRequest.count({
        where: { appointmentId: { in: [first, second] }, status: 'PENDING' },
      });
    expect(pending).toBe(0);
    const rows = await app.get(PrismaService).appointment.findMany({
      where: { id: { in: [first, second] } },
    });
    expect(rows.every((row) => row.status === 'CONFIRMED')).toBe(true);
  });

  it('allows a proposal that overlaps the original appointment and rejects a buffer collision', async () => {
    const overlapping = await book(
      CLIENT_A,
      clientAToken,
      '2027-06-18T14:00:00.000Z',
    );
    const created = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: overlapping,
            proposedStartAt: '2027-06-18T14:30:00.000Z',
            reason: 'Half an hour later, still overlapping the original hour',
          },
        ],
      });
    expect(created.status).toBe(201);
    const original = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({
        where: { id: overlapping },
      });
    expect(original.status).toBe('CONFIRMED');
    expect(original.startAt.toISOString()).toBe('2027-06-18T14:00:00.000Z');

    const early = await book(
      CLIENT_A,
      clientAToken,
      '2027-06-21T14:00:00.000Z',
    );
    const later = await book(
      CLIENT_B,
      clientBToken,
      '2027-06-21T16:00:00.000Z',
    );
    const crowded = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: later,
            proposedStartAt: '2027-06-21T15:10:00.000Z',
            reason: 'This runs into the cleaning buffer',
          },
        ],
      });
    expect(crowded.status).toBe(409);
    expect(early).toEqual(expect.any(String));
  });

  it('keeps the original appointment when the proposed time is taken or the request expires', async () => {
    const id = await book(CLIENT_A, clientAToken, '2027-06-23T14:00:00.000Z');
    const created = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: id,
            proposedStartAt: '2027-06-23T15:00:00.000Z',
            reason: 'One hour later',
          },
        ],
      });
    expect(created.status).toBe(201);
    const filler = await book(
      CLIENT_B,
      clientBToken,
      '2027-06-23T15:20:00.000Z',
    );
    const accepted = await request(server())
      .post(
        `/appointment-reschedule/${textAt(rowsBody(created.body)[0], 'id')}/accept`,
      )
      .set('Authorization', `Bearer ${clientAToken}`)
      .send();
    expect(accepted.status).toBe(409);
    const original = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({
        where: { id },
      });
    expect(original.status).toBe('CONFIRMED');
    expect(original.startAt.toISOString()).toBe('2027-06-23T14:00:00.000Z');
    const pendingId = textAt(rowsBody(created.body)[0], 'id');
    const closed = await app
      .get(PrismaService)
      .appointmentRescheduleRequest.findUniqueOrThrow({
        where: { id: pendingId },
      });
    expect(closed.status).toBe('SUPERSEDED');
    const notices = await app.get(PrismaService).notification.findMany({
      where: { type: 'APPOINTMENT_RESCHEDULE_UNAVAILABLE' },
    });
    const told = notices
      .filter((notice) => {
        const payload = notice.payload as { requestId?: string };
        return payload.requestId === pendingId;
      })
      .map((notice) => notice.userId)
      .sort();
    expect(told).toEqual([CLIENT_A, TECH_ID].sort());
    const replacement = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: id,
            proposedStartAt: '2027-06-23T12:00:00.000Z',
            reason: 'An earlier hour is open',
          },
        ],
      });
    expect(replacement.status).toBe(201);
    expect(textAt(rowsBody(replacement.body)[0], 'status')).toBe('PENDING');
    const expiryStart = new Date();
    expiryStart.setUTCDate(expiryStart.getUTCDate() + 1);
    expiryStart.setUTCHours(15, 0, 0, 0);
    const expiryAppointment = await book(
      CLIENT_A,
      clientAToken,
      expiryStart.toISOString(),
    );
    const expiryRequest = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 30,
        appointmentIds: [expiryAppointment],
        reason: 'Thirty minutes later',
      });
    expect(expiryRequest.status).toBe(201);
    const expiryId = textAt(rowsBody(expiryRequest.body)[0], 'id');
    expect(textAt(rowsBody(expiryRequest.body)[0], 'expiresAt')).toBe(
      new Date(expiryStart.getTime() + 30 * 60_000).toISOString(),
    );
    await app.get(PrismaService).appointmentRescheduleRequest.update({
      where: { id: expiryId },
      data: { expiresAt: new Date('2020-01-01T00:00:00.000Z') },
    });
    const listed = await request(server())
      .get('/appointment-reschedule?status=EXPIRED')
      .set('Authorization', `Bearer ${clientAToken}`);
    expect(listed.status).toBe(200);
    expect(
      rowsBody(listed.body).some((row) => textAt(row, 'id') === expiryId),
    ).toBe(true);
    const afterExpiry = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({
        where: { id: expiryAppointment },
      });
    expect(afterExpiry.status).toBe('CONFIRMED');
    expect(afterExpiry.startAt.toISOString()).toBe(expiryStart.toISOString());
    expect(filler).toEqual(expect.any(String));
  });

  it('waives a late cancellation and does not mark a no-show during an acknowledged delay', async () => {
    const waived = await book(
      CLIENT_A,
      clientAToken,
      '2027-06-24T14:00:00.000Z',
    );
    const blocked = await request(server())
      .post(`/appointment/${waived}/cancel`)
      .set('Authorization', `Bearer ${clientAToken}`)
      .send({ reason: 'Too soon' });
    expect(blocked.status).toBe(400);
    const proposal = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 45,
        appointmentIds: [waived],
        reason: 'Running 45 minutes late',
      });
    expect(proposal.status).toBe(201);
    const cancelled = await request(server())
      .post(`/appointment/${waived}/cancel`)
      .set('Authorization', `Bearer ${clientAToken}`)
      .send({ reason: 'I cannot wait' });
    expect(cancelled.status).toBe(201);
    expect(textAt(recordBody(cancelled.body), 'status')).toBe('CANCELLED');

    const watched = await book(
      CLIENT_B,
      clientBToken,
      '2027-07-06T14:00:00.000Z',
    );
    await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 20,
        appointmentIds: [watched],
        reason: 'Still running late',
      })
      .expect(201);
    const skipped = await claimNoShow(app.get(PrismaService), watched);
    expect(skipped.changed).toBe(false);
    const during = await app.get(PrismaService).appointment.findUniqueOrThrow({
      where: { id: watched },
    });
    expect(during.status).toBe('CONFIRMED');
  });

  it('rejects checked-in, cancelled, completed, and finished appointments', async () => {
    const prisma = app.get(PrismaService);
    const offering = await prisma.technicianService.findFirstOrThrow({
      where: { techId: TECH_ID, serviceId: SERVICE_ID },
    });
    async function seed(
      id: string,
      status: 'CHECKED_IN' | 'CANCELLED' | 'COMPLETED' | 'CONFIRMED',
      startAt: string,
      endAt: string,
    ) {
      await prisma.appointment.create({
        data: {
          id,
          clientId: CLIENT_A,
          techId: TECH_ID,
          serviceId: SERVICE_ID,
          technicianServiceId: offering.id,
          serviceName: 'Gel manicure reschedule',
          price: 90,
          durationMinutes: 60,
          currency: 'USD',
          bufferMinutes: 15,
          startAt: new Date(startAt),
          endAt: new Date(endAt),
          status,
        },
      });
    }
    await seed(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      'CHECKED_IN',
      '2027-06-25T14:00:00.000Z',
      '2027-06-25T15:00:00.000Z',
    );
    await prisma.checkin.create({
      data: { appointmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' },
    });
    await seed(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      'CANCELLED',
      '2027-06-25T15:00:00.000Z',
      '2027-06-25T16:00:00.000Z',
    );
    await seed(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      'COMPLETED',
      '2027-06-28T14:00:00.000Z',
      '2027-06-28T15:00:00.000Z',
    );
    await seed(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
      'CONFIRMED',
      '2020-01-02T14:00:00.000Z',
      '2020-01-02T15:00:00.000Z',
    );
    for (const id of [
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
    ]) {
      const response = await request(server())
        .post('/appointment-reschedule')
        .set('Authorization', `Bearer ${techToken}`)
        .send({
          delayMinutes: 15,
          appointmentIds: [id],
          reason: 'Trying to move a closed visit',
        });
      expect(response.status).toBe(400);
    }
  });

  it('moves reference photos onto the accepted appointment and records an audit', async () => {
    const id = await book(CLIENT_A, clientAToken, '2027-06-29T14:00:00.000Z');
    await app.get(PrismaService).storedImage.create({
      data: {
        ownerId: CLIENT_A,
        purpose: 'APPOINTMENT_REFERENCE',
        visibility: 'PRIVATE',
        bucket: 'nail-private',
        objectKey: `reference-${id}`,
        thumbnailKey: `reference-${id}-thumb`,
        contentType: 'image/jpeg',
        byteSize: 1200,
        width: 40,
        height: 40,
        appointmentId: id,
      },
    });
    const created = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 10,
        appointmentIds: [id],
        reason: 'Ten minutes late',
      });
    expect(created.status).toBe(201);
    await request(server())
      .post(
        `/appointment-reschedule/${textAt(rowsBody(created.body)[0], 'id')}/accept`,
      )
      .set('Authorization', `Bearer ${clientAToken}`)
      .send()
      .expect(201);
    const image = await app.get(PrismaService).storedImage.findFirstOrThrow({
      where: { objectKey: `reference-${id}` },
    });
    const successor = await app
      .get(PrismaService)
      .appointment.findFirstOrThrow({
        where: { rescheduledFromId: id },
      });
    expect(image.appointmentId).toBe(successor.id);
    expect(successor.price).toBe(90);
    const audit = await app.get(PrismaService).adminAuditLog.findFirst({
      where: {
        action: 'RESCHEDULE_ACCEPTED',
        targetId: textAt(rowsBody(created.body)[0], 'id'),
      },
    });
    expect(audit?.metadata).toMatchObject({
      appointmentId: id,
      newAppointmentId: successor.id,
    });
  });

  it('closes a holiday proposal and a client-chosen alternate time', async () => {
    const holidayAppointment = await book(
      CLIENT_B,
      clientBToken,
      '2027-07-02T14:00:00.000Z',
    );
    const holiday = await request(server())
      .post('/appointment-reschedule/preview')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        appointmentIds: [holidayAppointment],
        proposedStartAt: '2027-06-22T15:00:00.000Z',
      });
    expect(holiday.status).toBe(201);
    expect(rowsBody(recordBody(holiday.body).appointments)[0]?.available).toBe(
      false,
    );
    const holidayCreate = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: holidayAppointment,
            proposedStartAt: '2027-06-22T15:00:00.000Z',
            reason: 'The studio is closed that day',
          },
        ],
      });
    expect(holidayCreate.status).toBe(400);

    const id = await book(CLIENT_A, clientAToken, '2027-06-30T14:00:00.000Z');
    const created = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 30,
        appointmentIds: [id],
        reason: 'Running late, or pick another time',
      });
    expect(created.status).toBe(201);
    const alternate = await request(server())
      .post(`/appointment/${id}/reschedule`)
      .set('Authorization', `Bearer ${clientAToken}`)
      .send({ startAt: '2027-07-01T14:00:00.000Z' });
    expect(alternate.status).toBe(201);
    expect(recordBody(alternate.body).price).toBe(90);
    const requestRow = await app
      .get(PrismaService)
      .appointmentRescheduleRequest.findUniqueOrThrow({
        where: { id: textAt(rowsBody(created.body)[0], 'id') },
      });
    expect(requestRow.status).toBe('SUPERSEDED');
  });

  it('rejects acceptance once the proposed start has passed', async () => {
    const id = await book(CLIENT_A, clientAToken, '2027-10-07T14:00:00.000Z');
    const created = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 15,
        appointmentIds: [id],
        reason: 'Fifteen minutes later',
      });
    expect(created.status).toBe(201);
    const requestId = textAt(rowsBody(created.body)[0], 'id');
    const now = Date.now();
    const proposedStart = new Date(now - 60_000);
    await app.get(PrismaService).appointment.update({
      where: { id },
      data: {
        startAt: new Date(now - 16 * 60_000),
        endAt: new Date(now + 44 * 60_000),
      },
    });
    await app.get(PrismaService).appointmentRescheduleRequest.update({
      where: { id: requestId },
      data: {
        originalStartAt: new Date(now - 16 * 60_000),
        originalEndAt: new Date(now + 44 * 60_000),
        proposedStartAt: proposedStart,
        proposedEndAt: new Date(proposedStart.getTime() + 60 * 60_000),
        expiresAt: new Date(now + 2 * 60 * 60_000),
      },
    });
    const accepted = await request(server())
      .post(`/appointment-reschedule/${requestId}/accept`)
      .set('Authorization', `Bearer ${clientAToken}`)
      .send();
    expect(accepted.status).toBe(409);
    const row = await app
      .get(PrismaService)
      .appointmentRescheduleRequest.findUniqueOrThrow({
        where: { id: requestId },
      });
    const appointment = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('EXPIRED');
    expect(appointment.status).toBe('CONFIRMED');
    expect(appointment.startAt.toISOString()).toBe(
      new Date(now - 16 * 60_000).toISOString(),
    );
    const successors = await app.get(PrismaService).appointment.count({
      where: { rescheduledFromId: id },
    });
    expect(successors).toBe(0);
    const notices = await app.get(PrismaService).notification.findMany({
      where: { type: 'APPOINTMENT_RESCHEDULE_EXPIRED' },
    });
    const told = notices
      .filter((notice) => {
        const payload = notice.payload as { requestId?: string };
        return payload.requestId === requestId;
      })
      .map((notice) => notice.userId)
      .sort();
    expect(told).toEqual([CLIENT_A, TECH_ID].sort());
    await app.get(PrismaService).appointment.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
  });

  it('does not waive cancellation for an earlier proposed time', async () => {
    const earlier = await book(
      CLIENT_A,
      clientAToken,
      '2027-10-08T14:00:00.000Z',
    );
    const proposal = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: earlier,
            proposedStartAt: '2027-10-08T13:00:00.000Z',
            reason: 'I can start an hour earlier',
          },
        ],
      });
    expect(proposal.status).toBe(201);
    expect(rowsBody(proposal.body)[0]?.delayMinutes).toBe(-60);
    const cancelled = await request(server())
      .post(`/appointment/${earlier}/cancel`)
      .set('Authorization', `Bearer ${clientAToken}`)
      .send({ reason: 'I do not want the earlier time' });
    expect(cancelled.status).toBe(400);
    const kept = await app.get(PrismaService).appointment.findUniqueOrThrow({
      where: { id: earlier },
    });
    expect(kept.status).toBe('CONFIRMED');
  });

  it('accepts a later delay after the original end and before the proposed start', async () => {
    const prisma = app.get(PrismaService);
    const id = await book(CLIENT_A, clientAToken, '2027-12-03T14:00:00.000Z');
    const created = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 90,
        appointmentIds: [id],
        reason: 'An hour and a half later',
      });
    expect(created.status).toBe(201);
    const requestId = textAt(rowsBody(created.body)[0], 'id');
    await prisma.storedImage.create({
      data: {
        ownerId: CLIENT_A,
        purpose: 'APPOINTMENT_REFERENCE',
        visibility: 'PRIVATE',
        bucket: 'nail-private',
        objectKey: `reference-after-end-${id}`,
        thumbnailKey: `reference-after-end-${id}-thumb`,
        contentType: 'image/jpeg',
        byteSize: 100,
        width: 8,
        height: 8,
        appointmentId: id,
      },
    });
    const proposedStart = new Date('2027-12-03T15:30:00.000Z');
    await prisma.appointmentRescheduleRequest.update({
      where: { id: requestId },
      data: { expiresAt: proposedStart },
    });
    const realNow = () => new Date();
    clock.now = () => new Date(proposedStart.getTime() - 1);
    let accepted: { status: number; body: unknown } | undefined;
    try {
      const response = await request(server())
        .post(`/appointment-reschedule/${requestId}/accept`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send();
      accepted = { status: response.status, body: response.body };
    } finally {
      clock.now = realNow;
    }
    expect(accepted).toMatchObject({ status: 201 });
    const original = await prisma.appointment.findUniqueOrThrow({
      where: { id },
    });
    const successor = await prisma.appointment.findFirstOrThrow({
      where: { rescheduledFromId: id },
    });
    const photo = await prisma.storedImage.findFirstOrThrow({
      where: { objectKey: `reference-after-end-${id}` },
    });
    expect(original.status).toBe('RESCHEDULED');
    expect(successor.status).toBe('CONFIRMED');
    expect(successor.startAt.toISOString()).toBe(proposedStart.toISOString());
    expect(successor.price).toBe(90);
    expect(successor.durationMinutes).toBe(60);
    expect(successor.serviceName).toBe('Gel manicure reschedule');
    expect(photo.appointmentId).toBe(successor.id);

    const boundaryId = await book(
      CLIENT_B,
      clientBToken,
      '2027-12-04T14:00:00.000Z',
    );
    const boundaryRequest = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 90,
        appointmentIds: [boundaryId],
        reason: 'Exactly at the proposed start',
      });
    expect(boundaryRequest.status).toBe(201);
    const boundaryRequestId = textAt(rowsBody(boundaryRequest.body)[0], 'id');
    const boundaryStart = new Date('2027-12-04T15:30:00.000Z');
    await prisma.appointmentRescheduleRequest.update({
      where: { id: boundaryRequestId },
      data: { expiresAt: boundaryStart },
    });
    clock.now = () => boundaryStart;
    let boundary: { status: number } | undefined;
    try {
      const response = await request(server())
        .post(`/appointment-reschedule/${boundaryRequestId}/accept`)
        .set('Authorization', `Bearer ${clientBToken}`)
        .send();
      boundary = { status: response.status };
    } finally {
      clock.now = realNow;
    }
    expect(boundary?.status).toBe(409);
    const boundaryRow =
      await prisma.appointmentRescheduleRequest.findUniqueOrThrow({
        where: { id: boundaryRequestId },
      });
    const boundaryAppointment = await prisma.appointment.findUniqueOrThrow({
      where: { id: boundaryId },
    });
    expect(boundaryRow.status).toBe('EXPIRED');
    expect(boundaryAppointment.status).toBe('CONFIRMED');
    expect(boundaryAppointment.startAt.toISOString()).toBe(
      '2027-12-04T14:00:00.000Z',
    );
    expect(
      await prisma.appointment.count({
        where: { rescheduledFromId: boundaryId },
      }),
    ).toBe(0);

    const resolvedId = await book(
      CLIENT_A,
      clientAToken,
      '2027-12-06T14:00:00.000Z',
    );
    const resolvedRequest = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 30,
        appointmentIds: [resolvedId],
        reason: 'After the client has arrived',
      });
    expect(resolvedRequest.status).toBe(201);
    const resolvedRequestId = textAt(rowsBody(resolvedRequest.body)[0], 'id');
    await prisma.appointment.update({
      where: { id: resolvedId },
      data: { status: 'CHECKED_IN' },
    });
    await prisma.checkin.create({ data: { appointmentId: resolvedId } });
    const checkedIn = await request(server())
      .post(`/appointment-reschedule/${resolvedRequestId}/accept`)
      .set('Authorization', `Bearer ${clientAToken}`)
      .send();
    expect(checkedIn.status).toBe(409);
    expect(
      (
        await prisma.appointmentRescheduleRequest.findUniqueOrThrow({
          where: { id: resolvedRequestId },
        })
      ).status,
    ).toBe('SUPERSEDED');
    expect(
      (
        await prisma.appointment.findUniqueOrThrow({
          where: { id: resolvedId },
        })
      ).status,
    ).toBe('CHECKED_IN');
  });

  it('judges no-show protection from the effective closure', async () => {
    const prisma = app.get(PrismaService);
    const offering = await prisma.technicianService.findFirstOrThrow({
      where: { techId: TECH_ID, serviceId: SERVICE_ID },
    });
    const now = Date.now();
    async function seedVisit(startMs: number, clientId: string) {
      return prisma.appointment.create({
        data: {
          clientId,
          techId: TECH_ID,
          serviceId: SERVICE_ID,
          technicianServiceId: offering.id,
          serviceName: 'Gel manicure reschedule',
          price: 90,
          durationMinutes: 60,
          currency: 'USD',
          bufferMinutes: 15,
          startAt: new Date(startMs),
          endAt: new Date(startMs + 60 * 60_000),
          status: 'CONFIRMED',
        },
      });
    }
    const earlyDeadline = await seedVisit(now - 15 * 3_600_000, CLIENT_A);
    await prisma.appointmentRescheduleRequest.create({
      data: {
        appointmentId: earlyDeadline.id,
        technicianId: TECH_ID,
        clientId: CLIENT_A,
        originalStartAt: earlyDeadline.startAt,
        originalEndAt: earlyDeadline.endAt,
        proposedStartAt: new Date(
          earlyDeadline.startAt.getTime() + 30 * 60_000,
        ),
        proposedEndAt: new Date(earlyDeadline.endAt.getTime() + 30 * 60_000),
        delayMinutes: 30,
        reason: 'Deadline before the visit',
        personalizedMessage: '',
        status: 'PENDING',
        createdAt: new Date(earlyDeadline.startAt.getTime() - 60 * 60_000),
        expiresAt: new Date(earlyDeadline.startAt.getTime() - 15 * 60_000),
      },
    });
    await app
      .get(JobDispatch)
      .scheduleAppointment(earlyDeadline.id, earlyDeadline.startAt);
    const removedBeforeEarly = cancellations.removed.length;

    const lateDeadline = await seedVisit(now - 13 * 3_600_000, CLIENT_B);
    await prisma.appointmentRescheduleRequest.create({
      data: {
        appointmentId: lateDeadline.id,
        technicianId: TECH_ID,
        clientId: CLIENT_B,
        originalStartAt: lateDeadline.startAt,
        originalEndAt: lateDeadline.endAt,
        proposedStartAt: new Date(lateDeadline.startAt.getTime() + 45 * 60_000),
        proposedEndAt: new Date(lateDeadline.endAt.getTime() + 45 * 60_000),
        delayMinutes: 45,
        reason: 'Deadline after the visit started',
        personalizedMessage: '',
        status: 'PENDING',
        createdAt: new Date(lateDeadline.startAt.getTime() - 60 * 60_000),
        expiresAt: new Date(lateDeadline.startAt.getTime() + 10 * 60_000),
      },
    });
    await app
      .get(JobDispatch)
      .scheduleAppointment(lateDeadline.id, lateDeadline.startAt);

    const swept = await request(server())
      .get('/appointment-reschedule?status=EXPIRED')
      .set('Authorization', `Bearer ${techToken}`);
    expect(swept.status).toBe(200);
    expect(
      cancellations.removed.some((jobId) =>
        jobId.startsWith(`auto-cancel:${earlyDeadline.id}:`),
      ),
    ).toBe(false);
    expect(cancellations.removed.length).toBeGreaterThanOrEqual(
      removedBeforeEarly,
    );
    expect(
      cancellations.removed.some((jobId) =>
        jobId.startsWith(`auto-cancel:${lateDeadline.id}:`),
      ),
    ).toBe(true);
    expect((await claimNoShow(prisma, earlyDeadline.id)).changed).toBe(true);
    expect((await claimNoShow(prisma, lateDeadline.id)).changed).toBe(false);
    expect(
      (
        await prisma.appointment.findUniqueOrThrow({
          where: { id: lateDeadline.id },
        })
      ).status,
    ).toBe('CONFIRMED');

    const supersededLate = await seedVisit(now - 18 * 3_600_000, CLIENT_A);
    await prisma.appointmentRescheduleRequest.create({
      data: {
        appointmentId: supersededLate.id,
        technicianId: TECH_ID,
        clientId: CLIENT_A,
        originalStartAt: supersededLate.startAt,
        originalEndAt: supersededLate.endAt,
        proposedStartAt: new Date(
          supersededLate.startAt.getTime() + 80 * 60_000,
        ),
        proposedEndAt: new Date(supersededLate.endAt.getTime() + 80 * 60_000),
        delayMinutes: 80,
        reason: 'Replaced after the visit started',
        personalizedMessage: '',
        status: 'SUPERSEDED',
        createdAt: new Date(supersededLate.startAt.getTime() - 60 * 60_000),
        respondedAt: new Date(supersededLate.startAt.getTime() + 20 * 60_000),
        expiresAt: new Date(supersededLate.startAt.getTime() + 3 * 3_600_000),
      },
    });
    expect((await claimNoShow(prisma, supersededLate.id)).changed).toBe(false);

    const replaced = await book(
      CLIENT_A,
      clientAToken,
      '2027-12-07T14:00:00.000Z',
    );
    const pending = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 60,
        appointmentIds: [replaced],
        reason: 'That hour was taken',
      });
    expect(pending.status).toBe(201);
    await book(CLIENT_B, clientBToken, '2027-12-07T15:30:00.000Z');
    const pendingId = textAt(rowsBody(pending.body)[0], 'id');
    const lost = await request(server())
      .post(`/appointment-reschedule/${pendingId}/accept`)
      .set('Authorization', `Bearer ${clientAToken}`)
      .send();
    expect(lost.status).toBe(409);
    expect(
      (
        await prisma.appointmentRescheduleRequest.findUniqueOrThrow({
          where: { id: pendingId },
        })
      ).status,
    ).toBe('SUPERSEDED');
    const replacement = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: replaced,
            proposedStartAt: '2027-12-07T11:00:00.000Z',
            reason: 'A morning hour is open',
          },
        ],
      });
    expect(replacement.status).toBe(201);
    await request(server())
      .post(
        `/appointment-reschedule/${textAt(rowsBody(replacement.body)[0], 'id')}/withdraw`,
      )
      .set('Authorization', `Bearer ${techToken}`)
      .send()
      .expect(201);
    expect((await claimNoShow(prisma, replaced)).changed).toBe(true);
  });

  it('protects a client after a later delay is closed once the visit has started', async () => {
    const prisma = app.get(PrismaService);
    const offering = await prisma.technicianService.findFirstOrThrow({
      where: { techId: TECH_ID, serviceId: SERVICE_ID },
    });
    const now = Date.now();
    async function seedVisit(startMs: number, clientId: string) {
      return prisma.appointment.create({
        data: {
          clientId,
          techId: TECH_ID,
          serviceId: SERVICE_ID,
          technicianServiceId: offering.id,
          serviceName: 'Gel manicure reschedule',
          price: 90,
          durationMinutes: 60,
          currency: 'USD',
          bufferMinutes: 15,
          startAt: new Date(startMs),
          endAt: new Date(startMs + 60 * 60_000),
          status: 'CONFIRMED',
        },
      });
    }
    async function seedRequest(
      appointmentId: string,
      clientId: string,
      startMs: number,
      delayMinutes: number,
      status: 'PENDING' | 'EXPIRED' | 'WITHDRAWN' | 'DECLINED',
      respondedAt: Date | null,
    ) {
      return prisma.appointmentRescheduleRequest.create({
        data: {
          appointmentId,
          technicianId: TECH_ID,
          clientId,
          originalStartAt: new Date(startMs),
          originalEndAt: new Date(startMs + 60 * 60_000),
          proposedStartAt: new Date(startMs + delayMinutes * 60_000),
          proposedEndAt: new Date(startMs + (60 + delayMinutes) * 60_000),
          delayMinutes,
          reason: 'Technician delay',
          personalizedMessage: '',
          status,
          respondedAt,
          expiresAt: new Date(startMs + Math.max(delayMinutes, 1) * 60_000),
        },
      });
    }

    const pendingVisit = await seedVisit(now - 5 * 3_600_000, CLIENT_A);
    await seedRequest(
      pendingVisit.id,
      CLIENT_A,
      now - 5 * 3_600_000,
      480,
      'PENDING',
      null,
    );
    expect((await claimNoShow(prisma, pendingVisit.id)).changed).toBe(false);

    const expiredVisit = await seedVisit(now - 6 * 3_600_000, CLIENT_B);
    await seedRequest(
      expiredVisit.id,
      CLIENT_B,
      now - 6 * 3_600_000,
      20,
      'EXPIRED',
      new Date(now - 5 * 3_600_000),
    );
    expect((await claimNoShow(prisma, expiredVisit.id)).changed).toBe(false);

    const withdrawnVisit = await seedVisit(now - 20 * 60_000, CLIENT_A);
    const withdrawnRequest = await seedRequest(
      withdrawnVisit.id,
      CLIENT_A,
      now - 20 * 60_000,
      50,
      'PENDING',
      null,
    );
    await app
      .get(JobDispatch)
      .scheduleAppointment(withdrawnVisit.id, withdrawnVisit.startAt);
    const withdrawn = await request(server())
      .post(`/appointment-reschedule/${withdrawnRequest.id}/withdraw`)
      .set('Authorization', `Bearer ${techToken}`)
      .send();
    expect(withdrawn.status).toBe(201);
    expect(
      cancellations.removed.some((jobId) =>
        jobId.startsWith(`auto-cancel:${withdrawnVisit.id}:`),
      ),
    ).toBe(true);
    expect((await claimNoShow(prisma, withdrawnVisit.id)).changed).toBe(false);
    expect(
      (
        await prisma.appointment.findUniqueOrThrow({
          where: { id: withdrawnVisit.id },
        })
      ).status,
    ).toBe('CONFIRMED');

    const declinedVisit = await seedVisit(now - 2 * 3_600_000, CLIENT_B);
    const declinedRequest = await seedRequest(
      declinedVisit.id,
      CLIENT_B,
      now - 2 * 3_600_000,
      480,
      'PENDING',
      null,
    );
    const declined = await request(server())
      .post(`/appointment-reschedule/${declinedRequest.id}/decline`)
      .set('Authorization', `Bearer ${clientBToken}`)
      .send();
    expect(declined.status).toBe(201);
    expect((await claimNoShow(prisma, declinedVisit.id)).changed).toBe(false);

    const earlyWithdraw = await seedVisit(
      new Date('2027-11-02T14:00:00.000Z').getTime(),
      CLIENT_A,
    );
    const earlyRequest = await seedRequest(
      earlyWithdraw.id,
      CLIENT_A,
      new Date('2027-11-02T14:00:00.000Z').getTime(),
      20,
      'PENDING',
      null,
    );
    const removedBefore = cancellations.removed.length;
    await request(server())
      .post(`/appointment-reschedule/${earlyRequest.id}/withdraw`)
      .set('Authorization', `Bearer ${techToken}`)
      .send()
      .expect(201);
    expect(cancellations.removed.length).toBe(removedBefore);
    expect((await claimNoShow(prisma, earlyWithdraw.id)).changed).toBe(true);

    const earlierOffer = await seedVisit(now - 9 * 3_600_000, CLIENT_B);
    await seedRequest(
      earlierOffer.id,
      CLIENT_B,
      now - 9 * 3_600_000,
      -30,
      'DECLINED',
      new Date(now - 8 * 3_600_000),
    );
    expect((await claimNoShow(prisma, earlierOffer.id)).changed).toBe(true);
  });

  it('keeps one consistent result when accept races another action', async () => {
    const prisma = app.get(PrismaService);
    async function photo(appointmentId: string, ownerId: string) {
      await prisma.storedImage.create({
        data: {
          ownerId,
          purpose: 'APPOINTMENT_REFERENCE',
          visibility: 'PRIVATE',
          bucket: 'nail-private',
          objectKey: `reference-${appointmentId}`,
          thumbnailKey: `reference-${appointmentId}-thumb`,
          contentType: 'image/jpeg',
          byteSize: 100,
          width: 8,
          height: 8,
          appointmentId,
        },
      });
    }
    async function propose(appointmentId: string, minutes: number) {
      const created = await request(server())
        .post('/appointment-reschedule')
        .set('Authorization', `Bearer ${techToken}`)
        .send({
          delayMinutes: minutes,
          appointmentIds: [appointmentId],
          reason: 'Need a different time',
        });
      expect(created.status).toBe(201);
      return textAt(rowsBody(created.body)[0], 'id');
    }

    const withdrawVisit = await book(
      CLIENT_A,
      clientAToken,
      '2027-10-11T14:00:00.000Z',
    );
    await photo(withdrawVisit, CLIENT_A);
    const withdrawRequest = await propose(withdrawVisit, 15);
    const [withdrawAccept, withdrawResult] = await Promise.all([
      request(server())
        .post(`/appointment-reschedule/${withdrawRequest}/accept`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send(),
      request(server())
        .post(`/appointment-reschedule/${withdrawRequest}/withdraw`)
        .set('Authorization', `Bearer ${techToken}`)
        .send(),
    ]);
    await expectResolved(withdrawVisit, withdrawRequest, [
      withdrawAccept.status,
      withdrawResult.status,
    ]);

    const declineVisit = await book(
      CLIENT_A,
      clientAToken,
      '2027-10-12T14:00:00.000Z',
    );
    await photo(declineVisit, CLIENT_A);
    const declineRequest = await propose(declineVisit, 15);
    const [declineAccept, declineResult] = await Promise.all([
      request(server())
        .post(`/appointment-reschedule/${declineRequest}/accept`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send(),
      request(server())
        .post(`/appointment-reschedule/${declineRequest}/decline`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send(),
    ]);
    await expectResolved(declineVisit, declineRequest, [
      declineAccept.status,
      declineResult.status,
    ]);

    const cancelVisit = await book(
      CLIENT_A,
      clientAToken,
      '2027-10-13T14:00:00.000Z',
    );
    await photo(cancelVisit, CLIENT_A);
    const cancelRequest = await propose(cancelVisit, 30);
    const [cancelAccept, cancelResult] = await Promise.all([
      request(server())
        .post(`/appointment-reschedule/${cancelRequest}/accept`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send(),
      request(server())
        .post(`/appointment/${cancelVisit}/cancel`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send({ reason: 'I cannot make the later time' }),
    ]);
    const cancelState = await snapshot(cancelVisit, cancelRequest);
    if (cancelState.requestStatus === 'ACCEPTED') {
      expect(cancelAccept.status).toBe(201);
      expect([400, 409]).toContain(cancelResult.status);
      expect(cancelState.originalStatus).toBe('RESCHEDULED');
      expect(cancelState.successors).toBe(1);
      expect(cancelState.photoAppointmentId).toBe(cancelState.successorId);
    } else {
      expect(cancelResult.status).toBe(201);
      expect(cancelAccept.status).toBe(409);
      expect(cancelState.requestStatus).toBe('SUPERSEDED');
      expect(cancelState.originalStatus).toBe('CANCELLED');
      expect(cancelState.successors).toBe(0);
      expect(cancelState.photoAppointmentId).toBe(cancelVisit);
    }

    const expireVisit = await book(
      CLIENT_A,
      clientAToken,
      '2027-10-14T14:00:00.000Z',
    );
    await photo(expireVisit, CLIENT_A);
    const expireRequest = await propose(expireVisit, 15);
    const [expireAccept] = await Promise.all([
      request(server())
        .post(`/appointment-reschedule/${expireRequest}/accept`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send(),
      app.get(PrismaService).appointmentRescheduleRequest.updateMany({
        where: { id: expireRequest, status: 'PENDING' },
        data: { expiresAt: new Date('2020-01-01T00:00:00.000Z') },
      }),
    ]);
    const expireState = await snapshot(expireVisit, expireRequest);
    if (expireState.requestStatus === 'ACCEPTED') {
      expect(expireAccept.status).toBe(201);
      expect(expireState.originalStatus).toBe('RESCHEDULED');
      expect(expireState.successors).toBe(1);
      expect(expireState.photoAppointmentId).toBe(expireState.successorId);
    } else {
      expect(expireAccept.status).toBe(409);
      expect(expireState.requestStatus).toBe('EXPIRED');
      expect(expireState.originalStatus).toBe('CONFIRMED');
      expect(expireState.successors).toBe(0);
      expect(expireState.photoAppointmentId).toBe(expireVisit);
    }

    const tomorrow = new Date();
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    tomorrow.setUTCHours(12, 0, 0, 0);
    const checkInVisit = await book(
      CLIENT_A,
      clientAToken,
      tomorrow.toISOString(),
    );
    await photo(checkInVisit, CLIENT_A);
    const checkInRequest = await propose(checkInVisit, 15);
    const [checkAccept, checkResult] = await Promise.all([
      request(server())
        .post(`/appointment-reschedule/${checkInRequest}/accept`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send(),
      request(server())
        .post(`/appointment/${checkInVisit}/checkin`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send(),
    ]);
    const checkState = await snapshot(checkInVisit, checkInRequest);
    if (checkState.requestStatus === 'ACCEPTED') {
      expect(checkAccept.status).toBe(201);
      expect(checkResult.status).toBe(409);
      expect(checkState.originalStatus).toBe('RESCHEDULED');
      expect(checkState.successors).toBe(1);
      expect(checkState.photoAppointmentId).toBe(checkState.successorId);
    } else {
      expect(checkResult.status).toBe(201);
      expect(checkAccept.status).toBe(409);
      expect(checkState.requestStatus).toBe('SUPERSEDED');
      expect(checkState.originalStatus).toBe('CHECKED_IN');
      expect(checkState.successors).toBe(0);
      expect(checkState.photoAppointmentId).toBe(checkInVisit);
    }

    const first = await book(
      CLIENT_A,
      clientAToken,
      '2027-10-16T14:00:00.000Z',
    );
    const second = await book(
      CLIENT_B,
      clientBToken,
      '2027-10-16T16:00:00.000Z',
    );
    await photo(first, CLIENT_A);
    await photo(second, CLIENT_B);
    const firstRequest = await request(server())
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        proposals: [
          {
            appointmentId: first,
            proposedStartAt: '2027-10-16T11:00:00.000Z',
            reason: 'Late morning is open',
          },
        ],
      });
    expect(firstRequest.status).toBe(201);
    const firstRequestId = textAt(rowsBody(firstRequest.body)[0], 'id');
    const secondVisit = await prisma.appointment.findUniqueOrThrow({
      where: { id: second },
    });
    const secondRequest = await prisma.appointmentRescheduleRequest.create({
      data: {
        appointmentId: second,
        technicianId: TECH_ID,
        clientId: CLIENT_B,
        originalStartAt: secondVisit.startAt,
        originalEndAt: secondVisit.endAt,
        proposedStartAt: new Date('2027-10-16T12:10:00.000Z'),
        proposedEndAt: new Date('2027-10-16T13:10:00.000Z'),
        delayMinutes: -230,
        reason: 'This overlaps the other proposal buffer',
        personalizedMessage: '',
        status: 'PENDING',
        expiresAt: new Date('2027-10-16T12:10:00.000Z'),
      },
    });
    const [firstAccept, secondAccept] = await Promise.all([
      request(server())
        .post(`/appointment-reschedule/${firstRequestId}/accept`)
        .set('Authorization', `Bearer ${clientAToken}`)
        .send(),
      request(server())
        .post(`/appointment-reschedule/${secondRequest.id}/accept`)
        .set('Authorization', `Bearer ${clientBToken}`)
        .send(),
    ]);
    expect([firstAccept.status, secondAccept.status].sort()).toEqual([
      201, 409,
    ]);
    const firstState = await snapshot(first, firstRequestId);
    const secondState = await snapshot(second, secondRequest.id);
    const acceptedCount = [firstState, secondState].filter(
      (state) => state.requestStatus === 'ACCEPTED',
    ).length;
    expect(acceptedCount).toBe(1);
    expect(firstState.successors + secondState.successors).toBe(1);
    for (const state of [firstState, secondState]) {
      if (state.requestStatus === 'ACCEPTED') {
        expect(state.originalStatus).toBe('RESCHEDULED');
        expect(state.photoAppointmentId).toBe(state.successorId);
      } else {
        expect(state.requestStatus).toBe('SUPERSEDED');
        expect(state.originalStatus).toBe('CONFIRMED');
        expect(state.photoAppointmentId).not.toBe(state.successorId);
      }
    }
  });

  async function snapshot(appointmentId: string, requestId: string) {
    const prisma = app.get(PrismaService);
    const requestRow =
      await prisma.appointmentRescheduleRequest.findUniqueOrThrow({
        where: { id: requestId },
      });
    const original = await prisma.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
    });
    const successor = await prisma.appointment.findFirst({
      where: { rescheduledFromId: appointmentId },
    });
    const image = await prisma.storedImage.findFirst({
      where: { objectKey: `reference-${appointmentId}` },
    });
    return {
      requestStatus: requestRow.status,
      originalStatus: original.status,
      successors: successor ? 1 : 0,
      successorId: successor?.id ?? null,
      photoAppointmentId: image?.appointmentId ?? null,
    };
  }

  async function expectResolved(
    appointmentId: string,
    requestId: string,
    statuses: number[],
  ) {
    expect(statuses.sort()).toEqual([201, 409]);
    const state = await snapshot(appointmentId, requestId);
    if (state.requestStatus === 'ACCEPTED') {
      expect(state.originalStatus).toBe('RESCHEDULED');
      expect(state.successors).toBe(1);
      expect(state.photoAppointmentId).toBe(state.successorId);
      return;
    }
    expect(['DECLINED', 'WITHDRAWN']).toContain(state.requestStatus);
    expect(state.originalStatus).toBe('CONFIRMED');
    expect(state.successors).toBe(0);
    expect(state.photoAppointmentId).toBe(appointmentId);
  }
});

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

function textAt(row: Record<string, unknown> | undefined, key: string): string {
  const value = row?.[key];
  if (typeof value !== 'string') throw new Error(`Expected ${key}`);
  return value;
}
