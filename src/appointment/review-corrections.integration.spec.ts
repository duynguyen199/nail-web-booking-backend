import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { execFileSync } from 'child_process';
import request from 'supertest';
import { AuthModule } from 'src/auth/auth.module';
import { AppointmentController } from 'src/appointment/appointment.controller';
import { AppointmentService } from 'src/appointment/appointment.service';
import { ImageService } from 'src/images/image.service';
import { PrismaImageStore } from 'src/images/prisma-image.store';
import type { S3ImageStorage } from 'src/images/image.storage';
import { NotificationModule } from 'src/notification/notification.module';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaModule } from 'src/prisma/prisma.module';
import { PrismaService } from 'src/prisma/prisma.service';
import { bullJobId, JobDispatch } from 'src/queue/job-dispatch';
import { ReminderProcessors } from 'src/appointment/processors/reminder/reminder.processors';
import { SchedulingModule } from 'src/scheduling/scheduling.module';
import { SmsService } from 'src/sms/sms.service';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const DATABASE_NAME = 'nail_test_review_corrections';
const CLIENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const OTHER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const TECH_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const SERVICE_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const INACTIVE_SERVICE_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';

class FakeQueue {
  adds: { name: string; data: unknown; opts: { jobId?: string } }[] = [];
  removed: string[] = [];
  fail = false;

  add(
    name: string,
    data: unknown,
    opts: { jobId?: string },
  ): Promise<{ id?: string }> {
    if (this.fail) return Promise.reject(new Error('Redis connection refused'));
    if (this.adds.some((entry) => entry.opts.jobId === opts.jobId)) {
      return Promise.reject(new Error('Job already exists'));
    }
    this.adds.push({ name, data, opts });
    return Promise.resolve({ id: opts.jobId });
  }

  remove(jobId: string): Promise<number> {
    this.removed.push(jobId);
    return Promise.resolve(1);
  }
}

describe('review corrections', () => {
  const reminders = new FakeQueue();
  const cancellations = new FakeQueue();
  let app: INestApplication;
  let databaseUrl = '';
  let clientToken = '';
  let otherToken = '';
  let techToken = '';
  let offeringId = '';
  let designId = '';
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = 'review-corrections-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.RESCHEDULE_NOTICE_HOURS = '24';
    process.env.CANCELLATION_NOTICE_HOURS = '24';
    process.env.DELAY_WAIVER_MINUTES = '10';
    process.env.RESCHEDULE_LIMIT = '3';
    process.env.CHECKIN_EARLY_MINUTES = '30';
    process.env.LATE_THRESHOLD_MIN = '30';
    process.env.FRONTEND_URL = 'http://studio.example';
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, AuthModule, NotificationModule, SchedulingModule],
      controllers: [AppointmentController],
      providers: [
        AppointmentService,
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

    const prisma = app.get(PrismaService);
    await prisma.user.createMany({
      data: [
        user(CLIENT_ID, 'client_review', 'CLIENT', '+12025550111'),
        user(OTHER_ID, 'other_review', 'CLIENT', '+12025550112'),
        {
          ...user(TECH_ID, 'tech_review', 'NAIL_TECH', '+12025550113'),
          technicianStatus: 'APPROVED',
        },
      ],
    });
    await prisma.nailTechProfile.create({
      data: {
        userId: TECH_ID,
        yearOfExp: 4,
        bufferMinutes: 0,
        timeZone: 'America/New_York',
        workingHours: { start: '00:00', end: '23:59' },
      },
    });
    await prisma.service.create({
      data: {
        id: SERVICE_ID,
        name: 'Gel manicure',
        description: 'Review service',
        durationMinutes: 60,
        price: 40,
        isActive: true,
      },
    });
    await prisma.service.create({
      data: {
        id: INACTIVE_SERVICE_ID,
        name: 'Retired set',
        description: 'Inactive catalog service',
        durationMinutes: 60,
        price: 40,
        isActive: false,
      },
    });
    const offering = await prisma.technicianService.create({
      data: {
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        price: 90,
        durationMinutes: 60,
        isActive: true,
      },
    });
    offeringId = offering.id;
    await prisma.technicianService.create({
      data: {
        techId: TECH_ID,
        serviceId: INACTIVE_SERVICE_ID,
        price: 70,
        durationMinutes: 60,
        isActive: false,
      },
    });
    const design = await prisma.portfolioImage.create({
      data: {
        techId: TECH_ID,
        key: 'designs/review.jpg',
        url: 'https://example.com/review.jpg',
        technicianServiceId: offering.id,
        publication: 'PUBLISHED',
        audience: 'PUBLIC',
      },
    });
    designId = design.id;
    const jwt = app.get(JwtService);
    clientToken = jwt.sign({
      sub: CLIENT_ID,
      username: 'client_review',
      role: 'CLIENT',
    });
    otherToken = jwt.sign({
      sub: OTHER_ID,
      username: 'other_review',
      role: 'CLIENT',
    });
    techToken = jwt.sign({
      sub: TECH_ID,
      username: 'tech_review',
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

  function prisma() {
    return app.get(PrismaService);
  }

  it('lets only one of confirm and deny succeed', async () => {
    const id = await pendingVisit('2027-07-01T15:00:00.000Z');
    await prisma().notification.deleteMany({ where: { userId: CLIENT_ID } });
    const [confirmed, denied] = await Promise.all([
      request(server())
        .patch(`/appointment/${id}/confirm`)
        .set('Authorization', `Bearer ${techToken}`),
      request(server())
        .patch(`/appointment/${id}/deny`)
        .set('Authorization', `Bearer ${techToken}`)
        .send({ reason: 'The visit was already decided' }),
    ]);
    const statuses = [confirmed.status, denied.status].sort();
    expect(statuses).toEqual([200, 409]);
    const saved = await prisma().appointment.findUniqueOrThrow({
      where: { id },
    });
    expect(['CONFIRMED', 'DENIED']).toContain(saved.status);
    const notices = await prisma().notification.findMany({
      where: { userId: CLIENT_ID },
    });
    expect(notices).toHaveLength(1);
    expect(['APPOINTMENT_CONFIRMED', 'APPOINTMENT_DENIED']).toContain(
      notices[0]?.type,
    );
  });

  it('rejects a duplicate confirmation', async () => {
    const id = await pendingVisit('2027-07-02T15:00:00.000Z');
    await prisma().notification.deleteMany({ where: { userId: CLIENT_ID } });
    const [first, second] = await Promise.all([
      request(server())
        .patch(`/appointment/${id}/confirm`)
        .set('Authorization', `Bearer ${techToken}`),
      request(server())
        .patch(`/appointment/${id}/confirm`)
        .set('Authorization', `Bearer ${techToken}`),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const notices = await prisma().notification.findMany({
      where: { userId: CLIENT_ID, type: 'APPOINTMENT_CONFIRMED' },
    });
    expect(notices).toHaveLength(1);
    expect(
      (await prisma().appointment.findUnique({ where: { id } }))?.status,
    ).toBe('CONFIRMED');
  });

  it('keeps confirm from racing a cancel or a client reschedule', async () => {
    const cancelId = await pendingVisit('2027-07-03T15:00:00.000Z');
    const [confirmed, cancelled] = await Promise.all([
      request(server())
        .patch(`/appointment/${cancelId}/confirm`)
        .set('Authorization', `Bearer ${techToken}`),
      request(server())
        .post(`/appointment/${cancelId}/cancel`)
        .set('Authorization', `Bearer ${techToken}`)
        .send({ reason: 'Need the chair' }),
    ]);
    const cancelSaved = await prisma().appointment.findUniqueOrThrow({
      where: { id: cancelId },
    });
    expect(['CONFIRMED', 'CANCELLED']).toContain(cancelSaved.status);
    if (cancelSaved.status === 'CONFIRMED') expect(cancelled.status).toBe(409);
    if (cancelSaved.status === 'CANCELLED') {
      expect(
        [confirmed.status, cancelled.status].some((code) => code < 300),
      ).toBe(true);
    }

    const moveId = await pendingVisit('2027-07-04T15:00:00.000Z');
    const [kept, moved] = await Promise.all([
      request(server())
        .patch(`/appointment/${moveId}/confirm`)
        .set('Authorization', `Bearer ${techToken}`),
      request(server())
        .post(`/appointment/${moveId}/reschedule`)
        .set('Authorization', `Bearer ${clientToken}`)
        .send({ startAt: '2027-07-04T16:00:00.000Z' }),
    ]);
    expect([kept.status, moved.status].some((code) => code < 300)).toBe(true);
    const original = await prisma().appointment.findUniqueOrThrow({
      where: { id: moveId },
    });
    const child = await prisma().appointment.findFirst({
      where: { rescheduledFromId: moveId },
    });
    if (original.status === 'CONFIRMED') expect(child).toBeNull();
    if (original.status === 'RESCHEDULED') {
      expect(child?.status).toBe('PENDING');
      expect(child?.price).toBe(90);
      expect(child?.durationMinutes).toBe(60);
    }
  });

  it('refuses to complete a visit before it starts', async () => {
    const future = await visit(
      'CONFIRMED',
      new Date(Date.now() + 5 * 60 * 60 * 1000),
    );
    const tooSoon = await request(server())
      .patch(`/appointment/${future}/complete`)
      .set('Authorization', `Bearer ${techToken}`);
    expect(tooSoon.status).toBe(400);
    expect(
      (await prisma().appointment.findUnique({ where: { id: future } }))
        ?.status,
    ).toBe('CONFIRMED');
    const clientAttempt = await request(server())
      .patch(`/appointment/${future}/complete`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(clientAttempt.status).toBe(403);

    const started = await visit(
      'CONFIRMED',
      new Date(Date.now() - 60 * 60 * 1000),
    );
    const done = await request(server())
      .patch(`/appointment/${started}/complete`)
      .set('Authorization', `Bearer ${techToken}`);
    expect(done.status).toBe(200);
    expect(
      (await prisma().appointment.findUnique({ where: { id: started } }))
        ?.status,
    ).toBe('COMPLETED');
  });

  it('rejects a deleted, unpublished, private, or inactive design and keeps history', async () => {
    const booked = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        portfolioImageId: designId,
        startAt: '2027-07-06T15:00:00.000Z',
      });
    expect(booked.status).toBe(201);
    const appointmentId = text(booked.body, 'id');
    await prisma().portfolioImage.update({
      where: { id: designId },
      data: { deletedAt: new Date(), publication: 'ARCHIVED' },
    });
    const deleted = await book('2027-07-06T16:00:00.000Z', designId);
    expect(deleted.status).toBe(400);
    expect(JSON.stringify(deleted.body)).toContain('no longer available');
    expect(
      (await prisma().appointment.findUnique({ where: { id: appointmentId } }))
        ?.portfolioImageId,
    ).toBe(designId);

    await prisma().portfolioImage.update({
      where: { id: designId },
      data: { deletedAt: null, publication: 'ARCHIVED', audience: 'PUBLIC' },
    });
    expect((await book('2027-07-06T17:00:00.000Z', designId)).status).toBe(400);
    await prisma().portfolioImage.update({
      where: { id: designId },
      data: { publication: 'DRAFT' },
    });
    expect((await book('2027-07-06T18:00:00.000Z', designId)).status).toBe(400);
    await prisma().portfolioImage.update({
      where: { id: designId },
      data: { publication: 'PUBLISHED', audience: 'PRIVATE' },
    });
    const hidden = await book('2027-07-06T19:00:00.000Z', designId);
    expect(hidden.status).toBe(400);
    expect(JSON.stringify(hidden.body)).toContain('not available to book');
    await prisma().portfolioImage.update({
      where: { id: designId },
      data: { audience: 'PUBLIC', publication: 'PUBLISHED', deletedAt: null },
    });
    const inactive = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: INACTIVE_SERVICE_ID,
        startAt: '2027-07-06T20:00:00.000Z',
      });
    expect(inactive.status).toBe(400);
  });

  it('moves reference photos when the client chooses another time during a qualifying delay', async () => {
    const { start, next } = upcomingPair();
    const id = await visit('CONFIRMED', start, {
      price: 90,
      durationMinutes: 20,
      portfolioImageId: designId,
    });
    await referencePhoto(id);
    const blocked = await request(server())
      .post(`/appointment/${id}/reschedule`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ startAt: next.toISOString() });
    expect(blocked.status).toBe(400);
    expect(
      (
        await prisma().storedImage.findFirst({
          where: { objectKey: `ref-${id}` },
        })
      )?.appointmentId,
    ).toBe(id);

    await delay(id, start, 5);
    const short = await request(server())
      .post(`/appointment/${id}/reschedule`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ startAt: next.toISOString() });
    expect(short.status).toBe(400);
    await prisma().appointmentRescheduleRequest.deleteMany({
      where: { appointmentId: id },
    });
    await delay(id, start, -30);
    const earlier = await request(server())
      .post(`/appointment/${id}/reschedule`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ startAt: next.toISOString() });
    expect(earlier.status).toBe(400);
    await prisma().appointmentRescheduleRequest.deleteMany({
      where: { appointmentId: id },
    });
    await delay(id, start, 30);
    const moved = await request(server())
      .post(`/appointment/${id}/reschedule`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ startAt: next.toISOString() });
    expect(moved.status).toBe(201);
    const successorId = text(moved.body, 'id');
    expect(text(moved.body, 'price')).toBe('90');
    expect(text(moved.body, 'durationMinutes')).toBe('20');
    expect(text(moved.body, 'portfolioImageId')).toBe(designId);
    const photo = await prisma().storedImage.findFirstOrThrow({
      where: { objectKey: `ref-${id}` },
    });
    expect(photo.appointmentId).toBe(successorId);
    expect(photo.visibility).toBe('PRIVATE');
    expect(photo.purpose).toBe('APPOINTMENT_REFERENCE');
    const images = new ImageService(
      new PrismaImageStore(prisma()),
      {} as S3ImageStorage,
    );
    const visible = await images.listAppointmentReferences(
      CLIENT_ID,
      successorId,
    );
    expect(visible.map((image) => image.id)).toContain(photo.id);
    expect(visible[0]?.url).toBeNull();
    await expect(
      images.listAppointmentReferences(OTHER_ID, successorId),
    ).rejects.toThrow(/cannot view/);
    const technician = await images.listAppointmentReferences(
      TECH_ID,
      successorId,
    );
    expect(technician).toHaveLength(1);
  });

  it('checks the client in only inside the authorized window', async () => {
    const id = await visit('CONFIRMED', new Date(Date.now() + 10 * 60 * 1000));
    const stranger = await request(server())
      .post(`/appointment/${id}/checkin`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(stranger.status).toBe(403);
    const missing = await request(server()).post(`/appointment/${id}/checkin`);
    expect(missing.status).toBe(401);
    const technician = await request(server())
      .post(`/appointment/${id}/checkin`)
      .set('Authorization', `Bearer ${techToken}`);
    expect(technician.status).toBe(403);
    const checked = await request(server())
      .post(`/appointment/${id}/checkin`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(checked.status).toBe(201);
    const sent: string[] = [];
    const processor = new ReminderProcessors(prisma(), {
      sendSms: (_to: string, body: string) => {
        sent.push(body);
        return Promise.resolve();
      },
    } as unknown as SmsService);
    const ny = await visit('CONFIRMED', new Date('2026-12-18T15:00:00.000Z'));
    await processor.process(job(ny, '2026-12-18T15:00:00.000Z'));
    expect(sent[0]).toContain('10:00');
    expect(sent[0]).toContain('America/New_York');
    expect(sent[0]).toContain(
      `http://studio.example/client/appointments/${ny}`,
    );
    expect(sent[0]).not.toContain('/checkin/');
    expect(sent[0]).not.toContain('T15:00:00.000Z');
    await prisma().nailTechProfile.update({
      where: { userId: TECH_ID },
      data: { timeZone: 'America/Los_Angeles' },
    });
    const la = await visit('CONFIRMED', new Date('2026-12-19T15:00:00.000Z'));
    await processor.process(job(la, '2026-12-19T15:00:00.000Z'));
    expect(sent[1]).toContain('07:00');
    expect(sent[1]).toContain('America/Los_Angeles');
    await prisma().nailTechProfile.update({
      where: { userId: TECH_ID },
      data: { timeZone: 'America/New_York' },
    });
  });

  it('recovers reminder jobs without being blocked by other outbox rows', async () => {
    reminders.adds.length = 0;
    const appointmentId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
    const startAt = '2027-07-08T15:00:00.000Z';
    await prisma().notificationOutbox.createMany({
      data: Array.from({ length: 100 }, (_value, index) => ({
        dedupeKey: `external:email:reschedule.requested:${index}`,
        queue: 'external-notification',
        jobName: 'reschedule.requested',
        payload: { send: false },
        runAt: new Date('2027-01-01T00:00:00.000Z'),
      })),
    });
    await prisma().notificationOutbox.create({
      data: {
        dedupeKey: `reminder:${appointmentId}:${startAt}`,
        queue: 'reminderQueue',
        jobName: 'sendReminder',
        payload: { appointmentId, startAt },
        runAt: new Date('2027-07-07T15:00:00.000Z'),
        attempts: 5,
      },
    });
    const eligibleId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';
    await prisma().notificationOutbox.create({
      data: {
        dedupeKey: `reminder:${eligibleId}:${startAt}`,
        queue: 'reminderQueue',
        jobName: 'sendReminder',
        payload: { appointmentId: eligibleId, startAt },
        runAt: new Date('2027-07-07T16:00:00.000Z'),
      },
    });
    const recovered = await app.get(JobDispatch).recover();
    expect(recovered).toBe(1);
    expect(reminders.adds.map((entry) => entry.opts.jobId)).toEqual([
      bullJobId(`reminder:${eligibleId}:${startAt}`),
    ]);
    expect(reminders.adds[0]?.opts.jobId?.includes(':')).toBe(false);
    const exhausted = await prisma().notificationOutbox.findUnique({
      where: { dedupeKey: `reminder:${appointmentId}:${startAt}` },
    });
    expect(exhausted?.deliveredAt).toBeNull();
    const deferred = await prisma().notificationOutbox.count({
      where: { queue: 'external-notification', deliveredAt: null },
    });
    expect(deferred).toBe(100);
  });

  it('schedules reminder and no-show jobs in Redis and recovers after a disconnect', async () => {
    const url = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
    const prefix = `review-corrections-${process.pid}`;
    const live = new IORedis(url, { maxRetriesPerRequest: null });
    const remindersQueue = new Queue('reminderQueue', {
      connection: live,
      prefix,
    });
    const cancelQueue = new Queue('autoCancel', { connection: live, prefix });
    const dead = new IORedis(url, { maxRetriesPerRequest: null });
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
    const dispatch = new JobDispatch(
      prisma(),
      app.get(NotificationService),
      deadReminders,
      deadCancel,
    );
    const appointmentId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
    const start = new Date('2027-09-01T15:00:00.000Z');
    await dispatch.scheduleAppointment(appointmentId, start);
    const stored = await prisma().notificationOutbox.findMany({
      where: {
        dedupeKey: {
          in: [
            `reminder:${appointmentId}:${start.toISOString()}`,
            `auto-cancel:${appointmentId}:${start.toISOString()}`,
          ],
        },
      },
    });
    expect(stored).toHaveLength(2);
    expect(stored.every((row) => row.deliveredAt === null)).toBe(true);
    await expect(
      remindersQueue.add(
        'sendReminder',
        {},
        { jobId: `reminder:${appointmentId}:${start.toISOString()}` },
      ),
    ).rejects.toThrow(/Custom Id cannot contain :/);

    const recovered = new JobDispatch(
      prisma(),
      app.get(NotificationService),
      remindersQueue,
      cancelQueue,
    );
    expect(await recovered.recover()).toBe(2);
    const reminderJob = await remindersQueue.getJob(
      bullJobId(`reminder:${appointmentId}:${start.toISOString()}`),
    );
    const cancelJob = await cancelQueue.getJob(
      bullJobId(`auto-cancel:${appointmentId}:${start.toISOString()}`),
    );
    expect(reminderJob?.id?.includes(':')).toBe(false);
    expect(cancelJob).toBeTruthy();
    await recovered.scheduleAppointment(appointmentId, start);
    const again = await remindersQueue.getJobs([
      'waiting',
      'delayed',
      'paused',
    ]);
    expect(again.filter((job) => job.id === reminderJob?.id)).toHaveLength(1);
    await recovered.cancelAppointmentJobs(appointmentId, start);
    expect(
      await remindersQueue.getJob(
        bullJobId(`reminder:${appointmentId}:${start.toISOString()}`),
      ),
    ).toBeUndefined();
    await remindersQueue.obliterate({ force: true });
    await cancelQueue.obliterate({ force: true });
    await remindersQueue.close();
    await cancelQueue.close();
    await deadReminders.close();
    await deadCancel.close();
    dead.disconnect();
    await live.quit();
  }, 30000);

  async function pendingVisit(startAt: string): Promise<string> {
    return visit('PENDING', new Date(startAt));
  }

  async function visit(
    status: 'PENDING' | 'CONFIRMED',
    startAt: Date,
    extra: {
      price?: number;
      durationMinutes?: number;
      portfolioImageId?: string;
    } = {},
  ): Promise<string> {
    const duration = extra.durationMinutes ?? 60;
    const created = await prisma().appointment.create({
      data: {
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        technicianServiceId: offeringId,
        portfolioImageId: extra.portfolioImageId,
        serviceName: 'Gel manicure',
        price: extra.price ?? 90,
        durationMinutes: duration,
        currency: 'USD',
        bufferMinutes: 0,
        startAt,
        endAt: new Date(startAt.getTime() + duration * 60_000),
        status,
      },
    });
    return created.id;
  }

  function book(startAt: string, portfolioImageId: string) {
    return request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        portfolioImageId,
        startAt,
      });
  }

  async function referencePhoto(appointmentId: string): Promise<void> {
    await prisma().storedImage.create({
      data: {
        ownerId: CLIENT_ID,
        purpose: 'APPOINTMENT_REFERENCE',
        visibility: 'PRIVATE',
        bucket: 'nail-private',
        objectKey: `ref-${appointmentId}`,
        thumbnailKey: `ref-${appointmentId}-thumb`,
        contentType: 'image/jpeg',
        byteSize: 12,
        width: 8,
        height: 8,
        appointmentId,
      },
    });
  }

  async function delay(
    appointmentId: string,
    start: Date,
    delayMinutes: number,
  ): Promise<void> {
    const duration = 45 * 60_000;
    await prisma().appointmentRescheduleRequest.create({
      data: {
        appointmentId,
        technicianId: TECH_ID,
        clientId: CLIENT_ID,
        originalStartAt: start,
        originalEndAt: new Date(start.getTime() + duration),
        proposedStartAt: new Date(start.getTime() + delayMinutes * 60_000),
        proposedEndAt: new Date(
          start.getTime() + duration + delayMinutes * 60_000,
        ),
        delayMinutes,
        reason: 'Running late',
        personalizedMessage: '',
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
      },
    });
  }
});

function upcomingPair(): { start: Date; next: Date } {
  const start = new Date(Date.now() + 2 * 60 * 60 * 1000);
  start.setUTCMinutes(0, 0, 0);
  return { start, next: new Date(start.getTime() + 30 * 60 * 1000) };
}

function user(
  id: string,
  username: string,
  role: 'CLIENT' | 'NAIL_TECH',
  phoneNumber: string,
) {
  return {
    id,
    username,
    password: 'hash',
    email: `${username}@example.com`,
    phoneNumber,
    role,
    emailVerifiedAt: new Date('2026-12-01T00:00:00Z'),
    accountStatus: 'ACTIVE' as const,
  };
}

function text(body: unknown, key: string): string {
  if (typeof body !== 'object' || body === null || !(key in body)) return '';
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
}

function job(appointmentId: string, startAt: string) {
  return {
    data: { appointmentId, startAt },
  } as Parameters<ReminderProcessors['process']>[0];
}
