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
    process.env.RESCHEDULE_REQUEST_HOURS = '24';
    process.env.DELAY_WAIVER_MINUTES = '10';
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
    const pending = await app
      .get(PrismaService)
      .appointmentRescheduleRequest.findUniqueOrThrow({
        where: { id: pendingId },
      });
    expect(pending.status).toBe('PENDING');
    await app.get(PrismaService).appointmentRescheduleRequest.update({
      where: { id: pendingId },
      data: { expiresAt: new Date('2020-01-01T00:00:00.000Z') },
    });
    const listed = await request(server())
      .get('/appointment-reschedule?status=EXPIRED')
      .set('Authorization', `Bearer ${clientAToken}`);
    expect(listed.status).toBe(200);
    expect(
      rowsBody(listed.body).some((row) => textAt(row, 'id') === pendingId),
    ).toBe(true);
    const afterExpiry = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({
        where: { id },
      });
    expect(afterExpiry.status).toBe('CONFIRMED');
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
