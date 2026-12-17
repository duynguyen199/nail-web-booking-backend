import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthModule } from 'src/auth/auth.module';
import { AppointmentController } from 'src/appointment/appointment.controller';
import { AppointmentService } from 'src/appointment/appointment.service';
import { RescheduleRequestController } from 'src/appointment/reschedule-request.controller';
import { RescheduleRequestService } from 'src/appointment/reschedule-request.service';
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

const DATABASE_NAME = 'nail_test_reschedule_requests';
const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_CLIENT_ID = '11111111-1111-4111-8111-111111111112';
const TECH_ID = '22222222-2222-4222-8222-222222222222';
const NY_TECH_ID = '55555555-5555-4555-8555-555555555555';
const SERVICE_ID = '33333333-3333-4333-8333-333333333333';

class FakeQueue {
  adds: unknown[] = [];
  add(): Promise<{ id: string }> {
    this.adds.push(true);
    return Promise.resolve({ id: 'job' });
  }
  remove(): Promise<number> {
    return Promise.resolve(1);
  }
}

describe('client-approved rescheduling', () => {
  let app: INestApplication;
  let databaseUrl = '';
  let clientToken = '';
  let otherToken = '';
  let techToken = '';
  let nyToken = '';
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalNotice = process.env.CANCELLATION_NOTICE_HOURS;

  beforeAll(async () => {
    databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = 'reschedule-request-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.CANCELLATION_NOTICE_HOURS = '24';
    process.env.RESCHEDULE_NOTICE_HOURS = '24';
    process.env.RESCHEDULE_REQUEST_HOURS = '24';
    process.env.RESCHEDULE_REQUEST_MAX = '100';
    process.env.CHECKIN_EARLY_MINUTES = '20000';
    process.env.LATE_THRESHOLD_MIN = '30';
    const { execFileSync } = await import('child_process');
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, AuthModule, NotificationModule, SchedulingModule],
      controllers: [AppointmentController, RescheduleRequestController],
      providers: [
        AppointmentService,
        RescheduleRequestService,
        JobDispatch,
        { provide: getQueueToken('reminderQueue'), useValue: new FakeQueue() },
        { provide: getQueueToken('autoCancel'), useValue: new FakeQueue() },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();
    const prisma = app.get(PrismaService);
    const verified = new Date('2026-12-01T00:00:00.000Z');
    await prisma.user.createMany({
      data: [
        user(CLIENT_ID, 'client_move', 'client.move@example.com', 'CLIENT'),
        user(OTHER_CLIENT_ID, 'client_two', 'client.two@example.com', 'CLIENT'),
        user(TECH_ID, 'tech_move', 'tech.move@example.com', 'NAIL_TECH'),
        user(
          NY_TECH_ID,
          'tech_ny_move',
          'tech.ny.move@example.com',
          'NAIL_TECH',
        ),
      ],
    });
    await prisma.user.updateMany({
      data: { emailVerifiedAt: verified, accountStatus: 'ACTIVE' },
    });
    await prisma.user.updateMany({
      where: { role: 'NAIL_TECH' },
      data: { technicianStatus: 'APPROVED' },
    });
    await prisma.nailTechProfile.create({
      data: {
        userId: TECH_ID,
        yearOfExp: 4,
        bufferMinutes: 15,
        timeZone: 'UTC',
        workingHours: { start: '09:00', end: '17:00' },
      },
    });
    await prisma.nailTechProfile.create({
      data: {
        userId: NY_TECH_ID,
        yearOfExp: 4,
        bufferMinutes: 15,
        timeZone: 'America/New_York',
        workingHours: { monday: ['09:00-17:00'] },
      },
    });
    await prisma.service.create({
      data: {
        id: SERVICE_ID,
        name: 'Gel manicure',
        description: 'Saved at booking',
        durationMinutes: 30,
        price: 40,
        isActive: true,
      },
    });
    await prisma.technicianService.createMany({
      data: [
        {
          techId: TECH_ID,
          serviceId: SERVICE_ID,
          price: 85,
          durationMinutes: 60,
        },
        {
          techId: NY_TECH_ID,
          serviceId: SERVICE_ID,
          price: 90,
          durationMinutes: 60,
        },
      ],
    });
    const jwt = app.get(JwtService);
    clientToken = jwt.sign({
      sub: CLIENT_ID,
      username: 'client_move',
      role: 'CLIENT',
    });
    otherToken = jwt.sign({
      sub: OTHER_CLIENT_ID,
      username: 'client_two',
      role: 'CLIENT',
    });
    techToken = jwt.sign({
      sub: TECH_ID,
      username: 'tech_move',
      role: 'NAIL_TECH',
    });
    nyToken = jwt.sign({
      sub: NY_TECH_ID,
      username: 'tech_ny_move',
      role: 'NAIL_TECH',
    });
  }, 120000);

  afterAll(async () => {
    await app?.close();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalNotice === undefined)
      delete process.env.CANCELLATION_NOTICE_HOURS;
    else process.env.CANCELLATION_NOTICE_HOURS = originalNotice;
    dropDisposableDatabase(DATABASE_NAME);
  });

  function server() {
    return app.getHttpServer() as Parameters<typeof request>[0];
  }

  async function confirmed(
    startAt: string,
    client = clientToken,
    tech = TECH_ID,
  ) {
    const clientId = client === otherToken ? OTHER_CLIENT_ID : CLIENT_ID;
    const created = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${client}`)
      .send({ clientId, techId: tech, serviceId: SERVICE_ID, startAt });
    expect(created.status).toBe(201);
    const confirmedVisit = await request(server())
      .patch(`/appointment/${idOf(created)}/confirm`)
      .set(
        'Authorization',
        `Bearer ${tech === NY_TECH_ID ? nyToken : techToken}`,
      )
      .send();
    expect(confirmedVisit.status).toBe(200);
    return idOf(created);
  }

  it('moves a confirmed visit only after the client accepts, and keeps the snapshot', async () => {
    const id = await confirmed('2026-12-21T14:00:00.000Z');
    const prisma = app.get(PrismaService);
    await prisma.storedImage.create({
      data: {
        ownerId: CLIENT_ID,
        purpose: 'APPOINTMENT_REFERENCE',
        visibility: 'PRIVATE',
        bucket: 'nail-private',
        objectKey: `appointments/${id}/reference.jpg`,
        thumbnailKey: `appointments/${id}/reference-thumb.jpg`,
        contentType: 'image/jpeg',
        byteSize: 10,
        width: 8,
        height: 8,
        appointmentId: id,
      },
    });
    const preview = await request(server())
      .get('/appointment/reschedule-requests/preview')
      .query({ delayMinutes: 30 })
      .set('Authorization', `Bearer ${techToken}`);
    expect(preview.status).toBe(200);
    const previewRows = payload(preview).appointments as Array<{
      appointmentId: string;
      available: boolean;
    }>;
    expect(
      previewRows.some((row) => row.appointmentId === id && row.available),
    ).toBe(true);

    const blocked = await request(server())
      .post(`/appointment/${id}/reschedule`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({ startAt: '2026-12-21T15:00:00.000Z' });
    expect(blocked.status).toBe(400);

    const created = await request(server())
      .post('/appointment/reschedule-requests')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        appointmentId: id,
        delayMinutes: 30,
        reason: 'Running late',
        personalizedMessage: 'Sorry, the last set ran long.',
      });
    expect(created.status).toBe(201);
    const requestRow = rowsOf(created)[0];
    expect(requestRow.status).toBe('PENDING');
    const untouched = await prisma.appointment.findUniqueOrThrow({
      where: { id },
    });
    expect(untouched.startAt.toISOString()).toBe('2026-12-21T14:00:00.000Z');
    expect(untouched.price).toBe(85);

    const outsider = await request(server())
      .post(`/appointment/reschedule-requests/${String(requestRow.id)}/accept`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send();
    expect(outsider.status).toBe(403);

    const accepted = await request(server())
      .post(`/appointment/reschedule-requests/${String(requestRow.id)}/accept`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send();
    expect(accepted.status).toBe(201);
    expect(payload(accepted).status).toBe('ACCEPTED');
    const moved = await prisma.appointment.findUniqueOrThrow({
      where: { id },
      include: { referenceImages: true },
    });
    expect(moved.startAt.toISOString()).toBe('2026-12-21T14:30:00.000Z');
    expect(moved.endAt.toISOString()).toBe('2026-12-21T15:30:00.000Z');
    expect(moved.status).toBe('CONFIRMED');
    expect(moved.price).toBe(85);
    expect(moved.durationMinutes).toBe(60);
    expect(moved.referenceImages).toHaveLength(1);

    const again = await request(server())
      .post(`/appointment/reschedule-requests/${String(requestRow.id)}/accept`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send();
    expect(again.status).toBe(409);
    const prepared = await prisma.notificationOutbox.findMany({
      where: { queue: 'external-delivery' },
    });
    expect(prepared.length).toBeGreaterThan(0);
    expect(prepared.every((row) => row.deliveredAt === null)).toBe(true);
    expect(
      prepared
        .map((row) => (row.payload as { channel?: string }).channel)
        .sort(),
    ).toEqual(expect.arrayContaining(['email', 'push', 'sms']));
    const audit = await prisma.adminAuditLog.findFirst({
      where: {
        action: 'reschedule_request.accepted',
        targetId: String(requestRow.id),
      },
    });
    expect(audit?.actorUsername).toBe('client_move');
  });

  it('lets the client decline or the technician withdraw without moving the visit', async () => {
    const declinedId = await confirmed('2026-12-22T14:00:00.000Z');
    const declined = await ask(declinedId, { delayMinutes: 15 });
    const other = await request(server())
      .post(`/appointment/reschedule-requests/${declined}/decline`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send();
    expect(other.status).toBe(403);
    const response = await request(server())
      .post(`/appointment/reschedule-requests/${declined}/decline`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send();
    expect(response.status).toBe(201);
    expect(payload(response).status).toBe('DECLINED');
    const kept = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({ where: { id: declinedId } });
    expect(kept.startAt.toISOString()).toBe('2026-12-22T14:00:00.000Z');

    const withdrawnId = await confirmed('2026-12-23T14:00:00.000Z');
    const pending = await ask(withdrawnId, { delayMinutes: 15 });
    const withdrawn = await request(server())
      .post(`/appointment/reschedule-requests/${pending}/withdraw`)
      .set('Authorization', `Bearer ${techToken}`)
      .send();
    expect(withdrawn.status).toBe(201);
    expect(payload(withdrawn).status).toBe('WITHDRAWN');
    const notice = await app.get(PrismaService).notification.findFirst({
      where: { userId: CLIENT_ID, type: 'APPOINTMENT_RESCHEDULE_WITHDRAWN' },
    });
    expect(notice?.title).toMatch(/withdrew/);
    const still = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({ where: { id: withdrawnId } });
    expect(still.startAt.toISOString()).toBe('2026-12-23T14:00:00.000Z');
  });

  it('rejects a second pending request and a proposed time that was booked before acceptance', async () => {
    const id = await confirmed('2026-12-24T14:00:00.000Z');
    await ask(id, { delayMinutes: 30 });
    const duplicate = await request(server())
      .post('/appointment/reschedule-requests')
      .set('Authorization', `Bearer ${techToken}`)
      .send({ appointmentId: id, delayMinutes: 45, reason: 'Again' });
    expect(duplicate.status).toBe(409);

    const moving = await confirmed('2026-12-25T14:00:00.000Z');
    const pending = await ask(moving, { delayMinutes: 60 });
    const blocker = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({
        clientId: OTHER_CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        startAt: '2026-12-25T15:15:00.000Z',
      });
    expect(blocker.status).toBe(201);
    const accepted = await request(server())
      .post(`/appointment/reschedule-requests/${pending}/accept`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send();
    expect(accepted.status).toBe(409);
    const original = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({ where: { id: moving } });
    expect(original.startAt.toISOString()).toBe('2026-12-25T14:00:00.000Z');
    expect(original.status).toBe('CONFIRMED');
  });

  it('sends separate requests and refuses overlapping proposals', async () => {
    const first = await confirmed('2026-12-26T10:00:00.000Z');
    const second = await confirmed('2026-12-26T16:00:00.000Z', otherToken);
    await ask(first, { proposedStartAt: '2026-12-26T13:00:00.000Z' });
    const overlap = await askRaw(second, {
      proposedStartAt: '2026-12-26T13:00:00.000Z',
    });
    expect(overlap.status).toBe(409);
    const left = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({ where: { id: first } });
    expect(left.startAt.toISOString()).toBe('2026-12-26T10:00:00.000Z');

    const early = await confirmed('2026-12-27T10:00:00.000Z');
    const late = await confirmed('2026-12-27T15:00:00.000Z', otherToken);
    const sent = await request(server())
      .post('/appointment/reschedule-requests')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        appointmentIds: [early, late],
        delayMinutes: 30,
        reason: 'Running late',
        personalizedMessage: 'I will be 30 minutes late.',
      });
    expect(sent.status).toBe(201);
    expect(rowsOf(sent)).toHaveLength(2);
    expect(
      rowsOf(sent)
        .map((row) => row.clientId)
        .sort(),
    ).toEqual([CLIENT_ID, OTHER_CLIENT_ID].sort());
    const unchanged = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({ where: { id: early } });
    expect(unchanged.startAt.toISOString()).toBe('2026-12-27T10:00:00.000Z');
  });

  it('keeps the client reschedule path and waives cancellation notice after a technician delay', async () => {
    const id = await confirmed('2026-12-28T14:00:00.000Z');
    const pending = await ask(id, { delayMinutes: 30 });
    const moved = await request(server())
      .post(`/appointment/${id}/reschedule`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ startAt: '2026-12-28T16:00:00.000Z' });
    expect(moved.status).toBe(201);
    const superseded = await app
      .get(PrismaService)
      .appointmentRescheduleRequest.findUniqueOrThrow({
        where: { id: pending },
      });
    expect(superseded.status).toBe('SUPERSEDED');

    process.env.CANCELLATION_NOTICE_HOURS = '8784';
    try {
      const waiver = await confirmed('2026-12-29T14:00:00.000Z');
      const blocked = await request(server())
        .post(`/appointment/${waiver}/cancel`)
        .set('Authorization', `Bearer ${clientToken}`)
        .send({ reason: 'Too soon' });
      expect(blocked.status).toBe(400);
      await ask(waiver, { delayMinutes: 20 });
      const cancelled = await request(server())
        .post(`/appointment/${waiver}/cancel`)
        .set('Authorization', `Bearer ${clientToken}`)
        .send({ reason: 'The delay does not work' });
      expect(cancelled.status).toBe(201);
    } finally {
      process.env.CANCELLATION_NOTICE_HOURS = '24';
    }
  });

  it('refuses checked-in, completed, cancelled, and already-started visits', async () => {
    const checked = await confirmed('2026-12-30T14:00:00.000Z');
    await request(server())
      .post(`/appointment/${checked}/checkin`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send()
      .expect(201);
    expect((await askRaw(checked, { delayMinutes: 15 })).status).toBe(400);

    const done = await confirmed('2026-12-31T14:00:00.000Z');
    await request(server())
      .patch(`/appointment/${done}/complete`)
      .set('Authorization', `Bearer ${techToken}`)
      .send()
      .expect(200);
    expect((await askRaw(done, { delayMinutes: 15 })).status).toBe(400);

    const cancelled = await confirmed('2027-01-04T14:00:00.000Z');
    await request(server())
      .post(`/appointment/${cancelled}/cancel`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({ reason: 'Closed' })
      .expect(201);
    expect((await askRaw(cancelled, { delayMinutes: 15 })).status).toBe(400);

    const started = await confirmed('2027-01-05T14:00:00.000Z');
    await app
      .get(PrismaService)
      .$executeRawUnsafe(
        `UPDATE "Appointment" SET "startAt" = '2026-12-17T12:00:00.000Z', "endAt" = '2026-12-17T13:00:00.000Z' WHERE id = '${started}'`,
      );
    const late = await askRaw(started, { delayMinutes: 15 });
    expect(late.status).toBe(400);
    expect(JSON.stringify(late.body)).toMatch(/already started/);
  });

  it('does not mark a no-show while a technician delay is pending, and expires without moving the visit', async () => {
    const id = await confirmed('2027-01-06T14:00:00.000Z');
    const pending = await ask(id, { delayMinutes: 15 });
    const prisma = app.get(PrismaService);
    const held = await claimNoShow(prisma, id);
    expect(held.changed).toBe(false);
    expect(
      (await prisma.appointment.findUniqueOrThrow({ where: { id } })).status,
    ).toBe('CONFIRMED');
    await prisma.appointmentRescheduleRequest.update({
      where: { id: pending },
      data: { expiresAt: new Date('2026-12-01T00:00:00.000Z') },
    });
    const listed = await request(server())
      .get('/appointment/reschedule-requests')
      .set('Authorization', `Bearer ${clientToken}`);
    expect(listed.status).toBe(200);
    const expired = (listed.body as Array<{ id: string; status: string }>).find(
      (row) => row.id === pending,
    );
    expect(expired?.status).toBe('EXPIRED');
    expect(
      (
        await prisma.appointment.findUniqueOrThrow({ where: { id } })
      ).startAt.toISOString(),
    ).toBe('2027-01-06T14:00:00.000Z');
    const missed = await claimNoShow(prisma, id);
    expect(missed.changed).toBe(true);
  });

  it('rejects a delay onto a holiday or into another visit cleaning buffer', async () => {
    const prisma = app.get(PrismaService);
    await prisma.nailTechProfile.update({
      where: { userId: TECH_ID },
      data: {
        workingHours: {
          start: '09:00',
          end: '17:00',
          holidays: [{ date: '2027-01-07', name: 'Closed' }],
        },
      },
    });
    const holiday = await confirmed('2027-01-08T14:00:00.000Z');
    await prisma.appointment.update({
      where: { id: holiday },
      data: {
        startAt: new Date('2027-01-07T14:00:00.000Z'),
        endAt: new Date('2027-01-07T15:00:00.000Z'),
      },
    });
    const closed = await askRaw(holiday, { delayMinutes: 30 });
    expect(closed.status).toBe(400);
    await prisma.nailTechProfile.update({
      where: { userId: TECH_ID },
      data: { workingHours: { start: '09:00', end: '17:00' } },
    });

    const first = await confirmed('2027-01-12T14:00:00.000Z');
    await confirmed('2027-01-12T15:15:00.000Z', otherToken);
    const buffered = await askRaw(first, { delayMinutes: 45 });
    expect(buffered.status).toBe(409);
  });

  it('accepts only one of two simultaneous responses', async () => {
    const id = await confirmed('2027-01-13T14:00:00.000Z');
    const pending = await ask(id, { delayMinutes: 30 });
    const [first, second] = await Promise.all([
      request(server())
        .post(`/appointment/reschedule-requests/${pending}/accept`)
        .set('Authorization', `Bearer ${clientToken}`)
        .send(),
      request(server())
        .post(`/appointment/reschedule-requests/${pending}/accept`)
        .set('Authorization', `Bearer ${clientToken}`)
        .send(),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const visit = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({ where: { id } });
    expect(visit.startAt.toISOString()).toBe('2027-01-13T14:30:00.000Z');
    expect(visit.price).toBe(85);
  });

  it('keeps the booked duration across daylight saving when the client accepts', async () => {
    const winter = await confirmed(
      '2026-12-21T14:00:00.000Z',
      clientToken,
      NY_TECH_ID,
    );
    const winterRequest = await ask(winter, { delayMinutes: 60 }, nyToken);
    const winterAccepted = await request(server())
      .post(`/appointment/reschedule-requests/${winterRequest}/accept`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send();
    expect(winterAccepted.status).toBe(201);
    const winterVisit = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({ where: { id: winter } });
    expect(winterVisit.startAt.toISOString()).toBe('2026-12-21T15:00:00.000Z');
    expect(winterVisit.durationMinutes).toBe(60);

    const summer = await confirmed(
      '2027-03-15T13:00:00.000Z',
      clientToken,
      NY_TECH_ID,
    );
    const summerRequest = await ask(
      summer,
      { proposedStartAt: '2027-03-15T14:00:00.000Z' },
      nyToken,
    );
    await request(server())
      .post(`/appointment/reschedule-requests/${summerRequest}/accept`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send()
      .expect(201);
    const summerVisit = await app
      .get(PrismaService)
      .appointment.findUniqueOrThrow({ where: { id: summer } });
    expect(summerVisit.startAt.toISOString()).toBe('2027-03-15T14:00:00.000Z');
    expect(summerVisit.endAt.toISOString()).toBe('2027-03-15T15:00:00.000Z');
    expect(summerVisit.price).toBe(90);
  });

  async function ask(
    id: string,
    body: { delayMinutes?: number; proposedStartAt?: string },
    token = techToken,
  ) {
    const response = await askRaw(id, body, token);
    expect(response.status).toBe(201);
    return String(rowsOf(response)[0].id);
  }

  function askRaw(
    id: string,
    body: { delayMinutes?: number; proposedStartAt?: string },
    token = techToken,
  ) {
    return request(server())
      .post('/appointment/reschedule-requests')
      .set('Authorization', `Bearer ${token}`)
      .send({ appointmentId: id, reason: 'Running late', ...body });
  }
});

function user(
  id: string,
  username: string,
  email: string,
  role: 'CLIENT' | 'NAIL_TECH',
) {
  return {
    id,
    username,
    password: 'hash',
    email,
    phoneNumber: `+1202555${id.slice(-4)}`,
    role,
  };
}

function payload(response: { body: unknown }): Record<string, unknown> {
  if (
    typeof response.body !== 'object' ||
    response.body === null ||
    Array.isArray(response.body)
  ) {
    throw new Error('Expected an object response');
  }
  return response.body as Record<string, unknown>;
}

function rowsOf(response: { body: unknown }): Array<Record<string, unknown>> {
  if (!Array.isArray(response.body))
    throw new Error('Expected a list response');
  return response.body as Array<Record<string, unknown>>;
}

function idOf(response: { body: unknown }): string {
  const id = payload(response).id;
  if (typeof id !== 'string') throw new Error('Expected an appointment id');
  return id;
}
