import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from '../src/testing/isolated-database';

jest.setTimeout(120000);

const DATABASE_NAME = 'nail_test_e2e_reschedule';
const CLIENT_ID = '44444444-4444-4444-8444-444444444441';
const TECH_ID = '44444444-4444-4444-8444-444444444442';
const SERVICE_ID = '44444444-4444-4444-8444-444444444443';

describe('technician delay approval (e2e)', () => {
  let app: INestApplication;
  let databaseUrl = '';
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    process.env.REDIS_URL ??= 'redis://127.0.0.1:6379';
    process.env.JWT_SECRET = 'e2e-reschedule-secret-value';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.ADMIN_PROVISION_KEY = 'e2e-reschedule-provision';
    process.env.ADMIN_MFA_REQUIRED = 'false';
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';
    process.env.ALLOWED_ORIGINS = 'http://localhost:5173';
    process.env.RESCHEDULE_NOTICE_HOURS = '0';
    process.env.CANCELLATION_NOTICE_HOURS = '24';
    process.env.DELAY_WAIVER_MINUTES = '10';
    process.env.DEFAULT_CURRENCY = 'USD';
    delete process.env.SMTP_HOST;
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    const prisma = app.get(PrismaService);
    const verified = new Date('2026-12-01T00:00:00.000Z');
    await prisma.user.createMany({
      data: [
        {
          id: CLIENT_ID,
          username: 'e2e_reschedule_client',
          password: 'hash',
          email: 'e2e.reschedule.client@example.com',
          phoneNumber: '+12025550131',
          role: 'CLIENT',
          emailVerifiedAt: verified,
          accountStatus: 'ACTIVE',
        },
        {
          id: TECH_ID,
          username: 'e2e_reschedule_tech',
          password: 'hash',
          email: 'e2e.reschedule.tech@example.com',
          phoneNumber: '+12025550132',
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
        yearOfExp: 3,
        bufferMinutes: 15,
        timeZone: 'UTC',
        workingHours: { start: '09:00', end: '17:00' },
      },
    });
    await prisma.service.create({
      data: {
        id: SERVICE_ID,
        name: 'E2E gel',
        description: 'End to end',
        durationMinutes: 30,
        price: 40,
        isActive: true,
      },
    });
    await prisma.technicianService.create({
      data: {
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        price: 75,
        durationMinutes: 60,
        isActive: true,
      },
    });
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
      dropDisposableDatabase(DATABASE_NAME);
    }
  });

  function server() {
    return app.getHttpServer() as Parameters<typeof request>[0];
  }

  it('moves a confirmed appointment only after the client accepts', async () => {
    const jwt = app.get(JwtService);
    const clientToken = jwt.sign({
      sub: CLIENT_ID,
      username: 'e2e_reschedule_client',
      role: 'CLIENT',
    });
    const techToken = jwt.sign({
      sub: TECH_ID,
      username: 'e2e_reschedule_tech',
      role: 'NAIL_TECH',
    });
    const http = server();
    const booked = await request(http)
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        startAt: '2027-08-02T14:00:00.000Z',
      })
      .expect(201);
    const appointmentId = textAt(recordBody(booked.body), 'id');
    await request(http)
      .patch(`/appointment/${appointmentId}/confirm`)
      .set('Authorization', `Bearer ${techToken}`)
      .expect(200);
    await request(http)
      .post(`/appointment/${appointmentId}/reschedule`)
      .set('Authorization', `Bearer ${techToken}`)
      .send({ startAt: '2027-08-02T15:00:00.000Z' })
      .expect(400);

    const created = await request(http)
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 30,
        appointmentIds: [appointmentId],
        reason: 'Running behind',
      })
      .expect(201);
    const pending = rowsBody(created.body)[0];
    const requestId = textAt(pending, 'id');
    expect(textAt(pending, 'status')).toBe('PENDING');

    const accepted = await request(http)
      .post(`/appointment-reschedule/${requestId}/accept`)
      .set('Authorization', `Bearer ${clientToken}`)
      .expect(201);
    expect(textAt(recordBody(accepted.body), 'status')).toBe('ACCEPTED');

    const prisma = app.get(PrismaService);
    const original = await prisma.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
    });
    const successor = await prisma.appointment.findFirstOrThrow({
      where: { rescheduledFromId: appointmentId },
    });
    expect(original.status).toBe('RESCHEDULED');
    expect(successor.status).toBe('CONFIRMED');
    expect(successor.startAt.toISOString()).toBe('2027-08-02T14:30:00.000Z');
    expect(successor.price).toBe(75);
    expect(successor.durationMinutes).toBe(60);
    expect(successor.serviceName).toBe('E2E gel');
  });

  it('rejects a proposed start that is already in the past', async () => {
    const jwt = app.get(JwtService);
    const clientToken = jwt.sign({
      sub: CLIENT_ID,
      username: 'e2e_reschedule_client',
      role: 'CLIENT',
    });
    const techToken = jwt.sign({
      sub: TECH_ID,
      username: 'e2e_reschedule_tech',
      role: 'NAIL_TECH',
    });
    const http = server();
    const booked = await request(http)
      .post('/appointment')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        clientId: CLIENT_ID,
        techId: TECH_ID,
        serviceId: SERVICE_ID,
        startAt: '2027-08-04T14:00:00.000Z',
      })
      .expect(201);
    const appointmentId = textAt(recordBody(booked.body), 'id');
    await request(http)
      .patch(`/appointment/${appointmentId}/confirm`)
      .set('Authorization', `Bearer ${techToken}`)
      .expect(200);
    const created = await request(http)
      .post('/appointment-reschedule')
      .set('Authorization', `Bearer ${techToken}`)
      .send({
        delayMinutes: 15,
        appointmentIds: [appointmentId],
        reason: 'Fifteen minutes later',
      })
      .expect(201);
    const requestId = textAt(rowsBody(created.body)[0], 'id');
    const now = Date.now();
    await app.get(PrismaService).appointmentRescheduleRequest.update({
      where: { id: requestId },
      data: {
        proposedStartAt: new Date(now - 60_000),
        proposedEndAt: new Date(now + 59 * 60_000),
        expiresAt: new Date(now + 2 * 60 * 60_000),
      },
    });
    await app.get(PrismaService).appointment.update({
      where: { id: appointmentId },
      data: {
        startAt: new Date(now - 16 * 60_000),
        endAt: new Date(now + 44 * 60_000),
      },
    });
    await request(http)
      .post(`/appointment-reschedule/${requestId}/accept`)
      .set('Authorization', `Bearer ${clientToken}`)
      .expect(409);
    const prisma = app.get(PrismaService);
    const row = await prisma.appointmentRescheduleRequest.findUniqueOrThrow({
      where: { id: requestId },
    });
    const original = await prisma.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
    });
    expect(row.status).toBe('EXPIRED');
    expect(original.status).toBe('CONFIRMED');
    expect(
      await prisma.appointment.count({
        where: { rescheduledFromId: appointmentId },
      }),
    ).toBe(0);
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
