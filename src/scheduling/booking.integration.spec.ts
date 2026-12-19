import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import request from 'supertest';
import { AuthModule } from 'src/auth/auth.module';
import { AppointmentController } from 'src/appointment/appointment.controller';
import { AppointmentService } from 'src/appointment/appointment.service';
import { AutoCancelProcessor } from 'src/queue/auto-cancel.processor/auto-cancel.processor';
import { ReminderProcessors } from 'src/appointment/processors/reminder/reminder.processors';
import { NotificationModule } from 'src/notification/notification.module';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaModule } from 'src/prisma/prisma.module';
import { PrismaService } from 'src/prisma/prisma.service';
import { JobDispatch } from 'src/queue/job-dispatch';
import { SchedulingModule } from 'src/scheduling/scheduling.module';
import { SlotsController } from 'src/slots/slots.controller';
import { SlotsService } from 'src/slots/slots.service';
import { SmsService } from 'src/sms/sms.service';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const execFileAsync = promisify(execFile);
const DATABASE_NAME = 'nail_test_booking_reliability';
const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const TECH_ID = '22222222-2222-4222-8222-222222222222';
const NY_TECH_ID = '55555555-5555-4555-8555-555555555555';
const SERVICE_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_SERVICE_ID = '44444444-4444-4444-8444-444444444444';

class FakeQueue {
  fail = false;
  adds: {
    name: string;
    data: unknown;
    opts: { jobId?: string; attempts?: number };
  }[] = [];
  removed: string[] = [];

  add(
    name: string,
    data: unknown,
    opts: { jobId?: string; attempts?: number },
  ): Promise<{ id?: string }> {
    if (this.fail) return Promise.reject(new Error('Redis connection refused'));
    this.adds.push({ name, data, opts });
    return Promise.resolve({ id: opts.jobId });
  }

  remove(jobId: string): Promise<number> {
    this.removed.push(jobId);
    return Promise.resolve(1);
  }
}

describe('booking reliability', () => {
  const reminders = new FakeQueue();
  const cancellations = new FakeQueue();
  const sent: string[] = [];
  let app: INestApplication;
  let databaseUrl = '';
  let profileId = '';
  let offeringId = '';
  let designId = '';
  let otherDesignId = '';
  let clientToken = '';
  let techToken = '';
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = 'booking-reliability-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.ADMIN_PROVISION_KEY = 'booking-provision-key';
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';
    process.env.CANCELLATION_NOTICE_HOURS = '24';
    process.env.RESCHEDULE_NOTICE_HOURS = '24';
    process.env.RESCHEDULE_LIMIT = '3';
    process.env.CHECKIN_EARLY_MINUTES = '20000';
    process.env.LATE_THRESHOLD_MIN = '30';
    process.env.DEFAULT_CURRENCY = 'USD';
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });

    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, AuthModule, NotificationModule, SchedulingModule],
      controllers: [AppointmentController, SlotsController],
      providers: [
        AppointmentService,
        SlotsService,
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
    const verified = new Date('2026-12-01T00:00:00Z');
    await prisma.user.create({
      data: {
        id: CLIENT_ID,
        username: 'client_book',
        password: 'hash',
        email: 'client.book@example.com',
        phoneNumber: '+12025550101',
        role: 'CLIENT',
        emailVerifiedAt: verified,
        accountStatus: 'ACTIVE',
      },
    });
    await prisma.user.create({
      data: {
        id: TECH_ID,
        username: 'tech_book',
        password: 'hash',
        email: 'tech.book@example.com',
        phoneNumber: '+12025550102',
        role: 'NAIL_TECH',
        emailVerifiedAt: verified,
        accountStatus: 'ACTIVE',
        technicianStatus: 'APPROVED',
      },
    });
    await prisma.user.create({
      data: {
        id: NY_TECH_ID,
        username: 'tech_ny',
        password: 'hash',
        email: 'tech.ny@example.com',
        phoneNumber: '+12025550103',
        role: 'NAIL_TECH',
        emailVerifiedAt: verified,
        accountStatus: 'ACTIVE',
        technicianStatus: 'APPROVED',
      },
    });
    const profile = await prisma.nailTechProfile.create({
      data: {
        userId: TECH_ID,
        yearOfExp: 4,
        bufferMinutes: 0,
        timeZone: 'UTC',
        workingHours: { start: '09:00', end: '17:00' },
      },
    });
    profileId = profile.id;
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
        description: 'Catalog duration is not the booked duration',
        durationMinutes: 30,
        price: 40,
        isActive: true,
      },
    });
    await prisma.service.create({
      data: {
        id: OTHER_SERVICE_ID,
        name: 'Acrylic set',
        description: 'A different catalog service',
        durationMinutes: 90,
        price: 70,
        isActive: true,
      },
    });
    const offering = await prisma.technicianService.create({
      data: {
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        price: 85,
        durationMinutes: 60,
      },
    });
    offeringId = offering.id;
    const nyOffering = await prisma.technicianService.create({
      data: {
        techId: NY_TECH_ID,
        serviceId: SERVICE_ID,
        price: 90,
        durationMinutes: 60,
      },
    });
    const design = await prisma.portfolioImage.create({
      data: {
        techId: TECH_ID,
        key: 'designs/gel.jpg',
        url: 'https://example.com/gel.jpg',
        technicianServiceId: offering.id,
      },
    });
    designId = design.id;
    const other = await prisma.portfolioImage.create({
      data: {
        techId: TECH_ID,
        key: 'designs/acrylic.jpg',
        url: 'https://example.com/acrylic.jpg',
        technicianServiceId: (
          await prisma.technicianService.create({
            data: {
              techId: TECH_ID,
              serviceId: OTHER_SERVICE_ID,
              price: 120,
              durationMinutes: 90,
            },
          })
        ).id,
      },
    });
    otherDesignId = other.id;
    await prisma.technicianService.findUnique({ where: { id: nyOffering.id } });

    const jwt = app.get(JwtService);
    clientToken = jwt.sign({
      sub: CLIENT_ID,
      username: 'client_book',
      role: 'CLIENT',
    });
    techToken = jwt.sign({
      sub: TECH_ID,
      username: 'tech_book',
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

  function book(startAt: string, extra: Record<string, string> = {}) {
    return request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        startAt,
        ...extra,
      });
  }

  it('books through closing time at the technician price and duration', async () => {
    const slots = await request(server())
      .get('/slots')
      .query({ techId: profileId, serviceId: SERVICE_ID, date: '2026-12-21' });
    expect(slots.status).toBe(200);
    expect(payload(slots).techId).toBe(TECH_ID);
    expect(payload(slots).price).toBe(85);
    expect(payload(slots).durationMinutes).toBe(60);
    expect(payload(slots).currency).toBe('USD');
    const starts = startsOf(slots);
    expect(starts).toContain('2026-12-21T16:00:00.000Z');

    const created = await book('2026-12-21T16:00:00.000Z', {
      portfolioImageId: designId,
    });
    expect(created.status).toBe(201);
    expect(payload(created).techId).toBe(TECH_ID);
    expect(payload(created).endAt).toBe('2026-12-21T17:00:00.000Z');
    expect(payload(created).price).toBe(85);
    expect(payload(created).durationMinutes).toBe(60);
    expect(payload(created).serviceName).toBe('Gel manicure');
    expect(payload(created).currency).toBe('USD');
    expect(payload(created).portfolioImageId).toBe(designId);
    expect(payload(created).technicianServiceId).toBe(offeringId);

    await app.get(PrismaService).technicianService.update({
      where: { id: offeringId },
      data: { price: 130, durationMinutes: 45 },
    });
    const preserved = await app.get(PrismaService).appointment.findUnique({
      where: { id: idOf(created) },
    });
    expect(preserved?.price).toBe(85);
    expect(preserved?.durationMinutes).toBe(60);
    await app.get(PrismaService).technicianService.update({
      where: { id: offeringId },
      data: { price: 85, durationMinutes: 60 },
    });

    const tooLate = await book('2026-12-21T16:01:00.000Z');
    expect(tooLate.status).toBe(400);
    const mismatched = await book('2026-12-22T15:00:00.000Z', {
      portfolioImageId: otherDesignId,
    });
    expect(mismatched.status).toBe(400);
  });

  it('lets only one of two simultaneous bookings keep the slot', async () => {
    const body = {
      clientId: CLIENT_ID,
      techId: TECH_ID,
      serviceId: SERVICE_ID,
      startAt: '2026-12-22T14:00:00.000Z',
    };
    const [first, second] = await Promise.all([
      request(server())
        .post('/appointment')
        .set('Authorization', `Bearer ${clientToken}`)
        .send(body),
      request(server())
        .post('/appointment')
        .set('Authorization', `Bearer ${clientToken}`)
        .send(body),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
  });

  it('enforces buffer time and frees a slot after cancellation', async () => {
    const early = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: NY_TECH_ID,
        serviceId: SERVICE_ID,
        startAt: '2027-01-11T14:00:00.000Z',
      });
    expect(early.status).toBe(201);
    const tight = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: NY_TECH_ID,
        serviceId: SERVICE_ID,
        startAt: '2027-01-11T15:00:00.000Z',
      });
    expect(tight.status).toBe(409);
    const spaced = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: NY_TECH_ID,
        serviceId: SERVICE_ID,
        startAt: '2027-01-11T15:15:00.000Z',
      });
    expect(spaced.status).toBe(201);

    const cancelled = await request(server())
      .post(`/appointment/${idOf(early)}/cancel`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ reason: 'Need a later week' });
    expect(cancelled.status).toBe(201);
    expect(payload(cancelled).status).toBe('CANCELLED');
    const replacement = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: NY_TECH_ID,
        serviceId: SERVICE_ID,
        startAt: '2027-01-11T14:00:00.000Z',
      });
    expect(replacement.status).toBe(201);
  });

  it('keeps the snapshot when an appointment is rescheduled', async () => {
    const created = await book('2026-12-22T10:00:00.000Z');
    expect(created.status).toBe(201);
    const confirmed = await request(server())
      .patch(`/appointment/${idOf(created)}/confirm`)
      .set('Authorization', `Bearer ${techToken}`)
      .send();
    expect(confirmed.status).toBe(200);
    const moved = await request(server())
      .post(`/appointment/${idOf(created)}/reschedule`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ startAt: '2026-12-22T15:00:00.000Z' });
    expect(moved.status).toBe(201);
    expect(payload(moved).status).toBe('PENDING');
    expect(payload(moved).price).toBe(85);
    expect(payload(moved).durationMinutes).toBe(60);
    expect(payload(moved).rescheduledFromId).toBe(idOf(created));
    const previous = await app.get(PrismaService).appointment.findUnique({
      where: { id: idOf(created) },
    });
    expect(previous?.status).toBe('RESCHEDULED');
    const reused = await book('2026-12-22T10:00:00.000Z');
    expect(reused.status).toBe(201);
  });

  it('rejects a late client cancellation and shifts slots across daylight saving', async () => {
    process.env.CANCELLATION_NOTICE_HOURS = '720';
    const created = await book('2026-12-24T11:00:00.000Z');
    expect(created.status).toBe(201);
    await request(server())
      .patch(`/appointment/${idOf(created)}/confirm`)
      .set('Authorization', `Bearer ${techToken}`)
      .send()
      .expect(200);
    const blocked = await request(server())
      .post(`/appointment/${idOf(created)}/cancel`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ reason: 'Too soon' });
    expect(blocked.status).toBe(400);
    process.env.CANCELLATION_NOTICE_HOURS = '24';
    const released = await request(server())
      .post(`/appointment/${idOf(created)}/cancel`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({ reason: 'Technician released the time' });
    expect(released.status).toBe(201);

    const winter = await request(server()).get('/slots').query({
      techId: NY_TECH_ID,
      serviceId: SERVICE_ID,
      date: '2027-01-18',
    });
    const summer = await request(server()).get('/slots').query({
      techId: NY_TECH_ID,
      serviceId: SERVICE_ID,
      date: '2027-07-12',
    });
    const winterStarts = startsOf(winter);
    const summerStarts = startsOf(summer);
    expect(winterStarts).toContain('2027-01-18T14:00:00.000Z');
    expect(summerStarts).toContain('2027-07-12T13:00:00.000Z');
    const sunday = await request(server()).get('/slots').query({
      techId: NY_TECH_ID,
      serviceId: SERVICE_ID,
      date: '2027-01-10',
    });
    expect(payload(sunday).availableSlots).toEqual([]);
  });

  it('closes holidays and vacations and blocks a busy period', async () => {
    const prisma = app.get(PrismaService);
    await prisma.nailTechProfile.update({
      where: { userId: TECH_ID },
      data: {
        workingHours: {
          monday: ['09:00-12:00', '13:00-17:00'],
          tuesday: ['09:00-17:00'],
          wednesday: ['09:00-17:00'],
          thursday: ['09:00-17:00'],
          friday: ['09:00-17:00'],
          holidays: [{ date: '2026-12-25', name: 'Christmas' }],
          vacations: [{ startDate: '2026-12-28', endDate: '2026-12-30' }],
        },
      },
    });
    await prisma.availability.create({
      data: {
        techId: TECH_ID,
        startAt: new Date('2026-12-22T12:00:00Z'),
        endAt: new Date('2026-12-22T13:00:00Z'),
        status: 'BUSY',
      },
    });
    const holiday = await book('2026-12-25T15:00:00.000Z');
    expect(holiday.status).toBe(400);
    const vacation = await book('2026-12-28T15:00:00.000Z');
    expect(vacation.status).toBe(400);
    const lunch = await request(server()).get('/slots').query({
      techId: TECH_ID,
      serviceId: SERVICE_ID,
      date: '2026-12-21',
    });
    const lunchStarts = startsOf(lunch);
    expect(lunchStarts).toContain('2026-12-21T11:00:00.000Z');
    expect(lunchStarts).not.toContain('2026-12-21T12:00:00.000Z');
    const busy = await request(server()).get('/slots').query({
      techId: TECH_ID,
      serviceId: SERVICE_ID,
      date: '2026-12-22',
    });
    const busyStarts = startsOf(busy);
    expect(busyStarts).not.toContain('2026-12-22T12:00:00.000Z');
  });

  it('does not send a no-show after check-in and does not repeat reminders', async () => {
    const prisma = app.get(PrismaService);
    const checked = await prisma.appointment.create({
      data: {
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        serviceName: 'Gel manicure',
        price: 85,
        durationMinutes: 60,
        currency: 'USD',
        startAt: new Date('2026-12-01T15:00:00Z'),
        endAt: new Date('2026-12-01T16:00:00Z'),
        status: 'CHECKED_IN',
      },
    });
    await prisma.checkin.create({ data: { appointmentId: checked.id } });
    const missed = await prisma.appointment.create({
      data: {
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        serviceName: 'Gel manicure',
        price: 85,
        durationMinutes: 60,
        currency: 'USD',
        startAt: new Date('2026-12-01T18:00:00Z'),
        endAt: new Date('2026-12-01T19:00:00Z'),
        status: 'CONFIRMED',
      },
    });
    const processor = new AutoCancelProcessor(
      prisma,
      app.get(NotificationService),
      app.get(JobDispatch),
    );
    await processor.process(job(checked.id, checked.startAt.toISOString()));
    await processor.process(job(missed.id, missed.startAt.toISOString()));
    const checkedAfter = await prisma.appointment.findUnique({
      where: { id: checked.id },
    });
    const missedAfter = await prisma.appointment.findUnique({
      where: { id: missed.id },
    });
    expect(checkedAfter?.status).toBe('CHECKED_IN');
    expect(missedAfter?.status).toBe('NO_SHOW');
    const notices = await prisma.notification.findMany({
      where: { userId: CLIENT_ID, type: 'APPOINTMENT_NO_SHOW' },
    });
    expect(notices).toHaveLength(1);

    const upcoming = await prisma.appointment.create({
      data: {
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        serviceName: 'Gel manicure',
        price: 85,
        durationMinutes: 60,
        currency: 'USD',
        startAt: new Date('2026-12-26T15:00:00Z'),
        endAt: new Date('2026-12-26T16:00:00Z'),
        status: 'CONFIRMED',
      },
    });
    const sms = {
      sendSms: (to: string) => {
        sent.push(to);
        return Promise.resolve();
      },
    };
    const remindersProcessor = new ReminderProcessors(
      prisma,
      sms as unknown as SmsService,
    );
    await remindersProcessor.process(
      job(upcoming.id, upcoming.startAt.toISOString()),
    );
    await remindersProcessor.process(
      job(upcoming.id, upcoming.startAt.toISOString()),
    );
    await prisma.appointment.update({
      where: { id: upcoming.id },
      data: { status: 'CANCELLED', reminderSentAt: null },
    });
    await remindersProcessor.process(
      job(upcoming.id, upcoming.startAt.toISOString()),
    );
    expect(sent).toHaveLength(1);
  });

  it('keeps a failed queue job until Redis accepts it', async () => {
    const dispatch = app.get(JobDispatch);
    reminders.fail = true;
    await dispatch.scheduleAppointment(
      '66666666-6666-4666-8666-666666666666',
      new Date('2027-02-01T15:00:00Z'),
    );
    const pending = await app.get(PrismaService).notificationOutbox.findMany({
      where: { deliveredAt: null, queue: 'reminderQueue' },
    });
    expect(pending.length).toBeGreaterThan(0);
    reminders.fail = false;
    const recovered = await dispatch.recover();
    expect(recovered).toBeGreaterThan(0);
    expect(reminders.adds.some((entry) => entry.opts.attempts === 5)).toBe(
      true,
    );
    const left = await app.get(PrismaService).notificationOutbox.count({
      where: { deliveredAt: null, queue: 'reminderQueue' },
    });
    expect(left).toBe(0);
  });

  it('rejects a second overlapping insert in Postgres', async () => {
    const firstId = '77777777-7777-4777-8777-777777777777';
    const secondId = '88888888-8888-4888-8888-888888888888';
    const results = await Promise.allSettled([
      insertOverlap(databaseUrl, firstId),
      insertOverlap(databaseUrl, secondId),
    ]);
    const failure = results.find((result) => result.status === 'rejected');
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    expect(failure?.status).toBe('rejected');
    if (failure?.status === 'rejected') {
      expect(rejectionText(failure.reason)).toContain('Appointment_no_overlap');
    }
  });

  it('books an overnight shift with the same instants the slot list offers', async () => {
    const prisma = app.get(PrismaService);
    await prisma.nailTechProfile.update({
      where: { userId: NY_TECH_ID },
      data: {
        workingHours: { monday: ['22:00-02:00'] },
        bufferMinutes: 0,
      },
    });
    const monday = await request(server()).get('/slots').query({
      techId: NY_TECH_ID,
      serviceId: SERVICE_ID,
      date: '2027-02-01',
    });
    expect(monday.status).toBe(200);
    expect(startsOf(monday)).toContain('2027-02-02T03:00:00.000Z');
    const tuesday = await request(server()).get('/slots').query({
      techId: NY_TECH_ID,
      serviceId: SERVICE_ID,
      date: '2027-02-02',
    });
    expect(tuesday.status).toBe(200);
    expect(startsOf(tuesday)).toContain('2027-02-02T05:00:00.000Z');
    expect(startsOf(tuesday)).not.toContain('2027-02-02T03:00:00.000Z');

    const booked = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: NY_TECH_ID,
        serviceId: SERVICE_ID,
        startAt: '2027-02-02T03:00:00.000Z',
      });
    expect(booked.status).toBe(201);
    const earlyMorning = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: NY_TECH_ID,
        serviceId: SERVICE_ID,
        startAt: '2027-02-02T05:00:00.000Z',
      });
    expect(earlyMorning.status).toBe(201);
    const outside = await request(server())
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: NY_TECH_ID,
        serviceId: SERVICE_ID,
        startAt: '2027-02-02T08:00:00.000Z',
      });
    expect(outside.status).toBe(400);

    await prisma.nailTechProfile.update({
      where: { userId: NY_TECH_ID },
      data: {
        workingHours: { monday: ['09:00-17:00'] },
        bufferMinutes: 15,
      },
    });
  });

  it('offers 10:00-11:00 after a 09:00-09:45 appointment and a 15-minute cleaning buffer', async () => {
    const prisma = app.get(PrismaService);
    await prisma.nailTechProfile.update({
      where: { userId: TECH_ID },
      data: {
        bufferMinutes: 15,
        workingHours: { start: '09:00', end: '11:00' },
      },
    });
    await prisma.appointment.create({
      data: {
        id: '99999999-9999-4999-8999-999999999991',
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        serviceName: 'Gel manicure',
        price: 85,
        durationMinutes: 45,
        currency: 'USD',
        bufferMinutes: 15,
        startAt: new Date('2026-12-23T09:00:00.000Z'),
        endAt: new Date('2026-12-23T09:45:00.000Z'),
        status: 'CONFIRMED',
      },
    });

    const slots = await request(server()).get('/slots').query({
      techId: TECH_ID,
      serviceId: SERVICE_ID,
      date: '2026-12-23',
    });
    expect(slots.status).toBe(200);
    expect(startsOf(slots)).toContain('2026-12-23T10:00:00.000Z');
    const offered = (
      payload(slots).availableSlots as { startAt: string; endAt: string }[]
    ).find((slot) => slot.startAt === '2026-12-23T10:00:00.000Z');
    expect(offered?.endAt).toBe('2026-12-23T11:00:00.000Z');

    const booked = await book('2026-12-23T10:00:00.000Z');
    expect(booked.status).toBe(201);
    expect(payload(booked).endAt).toBe('2026-12-23T11:00:00.000Z');
  });

  it('rejects 09:45 when an earlier appointment still holds a 15-minute cleaning buffer', async () => {
    const prisma = app.get(PrismaService);
    await prisma.nailTechProfile.update({
      where: { userId: TECH_ID },
      data: {
        bufferMinutes: 0,
        workingHours: { start: '09:00', end: '17:00' },
      },
    });
    await prisma.appointment.create({
      data: {
        id: '99999999-9999-4999-8999-999999999992',
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        serviceName: 'Gel manicure',
        price: 85,
        durationMinutes: 45,
        currency: 'USD',
        bufferMinutes: 15,
        startAt: new Date('2026-12-31T09:00:00.000Z'),
        endAt: new Date('2026-12-31T09:45:00.000Z'),
        status: 'CONFIRMED',
      },
    });

    const slots = await request(server()).get('/slots').query({
      techId: TECH_ID,
      serviceId: SERVICE_ID,
      date: '2026-12-31',
    });
    expect(startsOf(slots)).not.toContain('2026-12-31T09:45:00.000Z');
    const rejected = await book('2026-12-31T09:45:00.000Z');
    expect(rejected.status).toBe(409);
  });

  it('offers 10:05 when the reserved cleaning period ends off the 15-minute grid', async () => {
    const prisma = app.get(PrismaService);
    await prisma.nailTechProfile.update({
      where: { userId: TECH_ID },
      data: {
        bufferMinutes: 15,
        workingHours: { start: '09:00', end: '12:00' },
      },
    });
    await prisma.appointment.create({
      data: {
        id: '99999999-9999-4999-8999-999999999993',
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        serviceName: 'Gel manicure',
        price: 85,
        durationMinutes: 50,
        currency: 'USD',
        bufferMinutes: 15,
        startAt: new Date('2027-01-07T09:00:00.000Z'),
        endAt: new Date('2027-01-07T09:50:00.000Z'),
        status: 'CONFIRMED',
      },
    });
    const slots = await request(server()).get('/slots').query({
      techId: TECH_ID,
      serviceId: SERVICE_ID,
      date: '2027-01-07',
    });
    expect(startsOf(slots)).toContain('2027-01-07T10:05:00.000Z');
    const booked = await book('2027-01-07T10:05:00.000Z');
    expect(booked.status).toBe(201);
  });

  it('rejects a booking whose cleaning time runs into the next appointment', async () => {
    const prisma = app.get(PrismaService);
    await prisma.nailTechProfile.update({
      where: { userId: TECH_ID },
      data: {
        bufferMinutes: 15,
        workingHours: { start: '09:00', end: '17:00' },
      },
    });
    await prisma.appointment.create({
      data: {
        id: '99999999-9999-4999-8999-999999999994',
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        serviceName: 'Gel manicure',
        price: 85,
        durationMinutes: 60,
        currency: 'USD',
        bufferMinutes: 0,
        startAt: new Date('2027-01-06T11:00:00.000Z'),
        endAt: new Date('2027-01-06T12:00:00.000Z'),
        status: 'CONFIRMED',
      },
    });
    const rejected = await book('2027-01-06T10:00:00.000Z');
    expect(rejected.status).toBe(409);
    const clear = await book('2027-01-06T09:00:00.000Z');
    expect(clear.status).toBe(201);
  });

  it('keeps a cleaning buffer that crosses midnight', async () => {
    const prisma = app.get(PrismaService);
    await prisma.nailTechProfile.update({
      where: { userId: TECH_ID },
      data: {
        bufferMinutes: 0,
        workingHours: { start: '00:00', end: '04:00' },
      },
    });
    await prisma.appointment.create({
      data: {
        id: '99999999-9999-4999-8999-999999999995',
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        serviceName: 'Gel manicure',
        price: 85,
        durationMinutes: 15,
        currency: 'USD',
        bufferMinutes: 20,
        startAt: new Date('2027-01-01T23:40:00.000Z'),
        endAt: new Date('2027-01-01T23:55:00.000Z'),
        status: 'CONFIRMED',
      },
    });
    const rejected = await book('2027-01-02T00:05:00.000Z');
    expect(rejected.status).toBe(409);
    const after = await book('2027-01-02T00:15:00.000Z');
    expect(after.status).toBe(201);
  });

  it('keeps appointment changes with the assigned technician', async () => {
    await app.get(PrismaService).nailTechProfile.update({
      where: { userId: TECH_ID },
      data: {
        bufferMinutes: 0,
        workingHours: { start: '09:00', end: '17:00' },
      },
    });
    const created = await book('2027-03-15T10:00:00.000Z');
    expect(created.status).toBe(201);
    const id = idOf(created);
    await request(server())
      .patch(`/appointment/${id}/confirm`)
      .set('Authorization', `Bearer ${clientToken}`)
      .expect(403);
    await request(server())
      .patch(`/appointment/${id}/confirm`)
      .set('Authorization', `Bearer ${techToken}`)
      .expect(200);
    await request(server()).get('/appointment').expect(401);
  });
});

function job(appointmentId: string, startAt: string) {
  return {
    data: { appointmentId, startAt },
  } as Parameters<AutoCancelProcessor['process']>[0];
}

function rejectionText(reason: unknown): string {
  if (typeof reason !== 'object' || reason === null) return '';
  const record = reason as { stderr?: unknown; message?: unknown };
  const stderr = Buffer.isBuffer(record.stderr)
    ? record.stderr.toString('utf8')
    : typeof record.stderr === 'string'
      ? record.stderr
      : '';
  const message = typeof record.message === 'string' ? record.message : '';
  return `${stderr}\n${message}`;
}

function payload(response: { body: unknown }): Record<string, unknown> {
  if (typeof response.body !== 'object' || response.body === null) {
    throw new Error('Expected an object response');
  }
  return response.body as Record<string, unknown>;
}

function idOf(response: { body: unknown }): string {
  const id = payload(response).id;
  if (typeof id !== 'string') throw new Error('Expected an appointment id');
  return id;
}

function startsOf(response: { body: unknown }): string[] {
  const slots = payload(response).availableSlots;
  if (!Array.isArray(slots)) throw new Error('Expected slots');
  return slots.map((slot: unknown) => {
    if (typeof slot !== 'object' || slot === null) {
      throw new Error('Expected a slot');
    }
    const startAt = (slot as { startAt?: unknown }).startAt;
    if (typeof startAt !== 'string') throw new Error('Expected a slot start');
    return startAt;
  });
}

function insertOverlap(databaseUrl: string, id: string): Promise<unknown> {
  const sql = `INSERT INTO "Appointment" (id, "clientId", "techId", "serviceId", "startAt", "endAt", status) VALUES ('${id}', '${CLIENT_ID}', '${TECH_ID}', '${SERVICE_ID}', '2026-12-27T08:00:00Z', '2026-12-27T09:00:00Z', 'PENDING')`;
  return execFileAsync('psql', [
    databaseUrl,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    sql,
  ]);
}
