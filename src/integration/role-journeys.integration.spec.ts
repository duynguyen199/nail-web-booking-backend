import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { createServer, type Server } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import { AppModule } from 'src/app.module';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';
import S3rver from 's3rver';

const DATABASE_NAME = 'nail_test_role_journeys';
const PUBLIC_BUCKET = 'nail-journey-public';
const PRIVATE_BUCKET = 'nail-journey-private';

jest.setTimeout(120000);

describe('client, technician, and administrator journeys', () => {
  const messages: string[] = [];
  let app: INestApplication;
  let storage: S3rver;
  let smtp: Server;
  let databaseUrl = '';

  beforeAll(async () => {
    const smtpPort = await listenSmtp(messages, (server) => {
      smtp = server;
    });
    const directory = mkdtempSync(join(tmpdir(), 'nail-journey-'));
    storage = new S3rver({
      port: 0,
      address: '127.0.0.1',
      silent: true,
      directory,
      resetOnClose: true,
      vhostBuckets: false,
      allowMismatchedSignatures: true,
      configureBuckets: [{ name: PUBLIC_BUCKET }, { name: PRIVATE_BUCKET }],
    });
    const address = await storage.run();
    if (!address || typeof address === 'string') {
      throw new Error('Isolated S3 server did not return a port');
    }
    const endpoint = `http://127.0.0.1:${address.port}`;
    databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    process.env.REDIS_URL = 'redis://127.0.0.1:6379';
    process.env.JWT_SECRET = 'journey-integration-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.ADMIN_PROVISION_KEY = 'journey-provision-key';
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = String(smtpPort);
    process.env.SMTP_SECURE = 'false';
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    process.env.EMAIL_FROM = 'noreply@localhost';
    process.env.S3_ENDPOINT = endpoint;
    process.env.S3_REGION = 'us-east-1';
    process.env.S3_ACCESS_KEY = 'S3RVER';
    process.env.S3_SECRET_KEY = 'S3RVER';
    process.env.S3_FORCE_PATH_STYLE = 'true';
    process.env.S3_BUCKET = PUBLIC_BUCKET;
    process.env.S3_PUBLIC_BUCKET = PUBLIC_BUCKET;
    process.env.S3_PRIVATE_BUCKET = PRIVATE_BUCKET;
    process.env.S3_PUBLIC_BASE_URL = `${endpoint}/${PUBLIC_BUCKET}`;
    process.env.IMAGE_MAX_BYTES = '20000';
    process.env.IMAGE_MAX_DIMENSION = '1600';
    process.env.IMAGE_THUMBNAIL_SIZE = '32';
    process.env.TWILIO_ACCOUNT_SID = 'AC00000000000000000000000000000000';
    process.env.TWILIO_AUTH_TOKEN = 'journey-twilio-token';
    process.env.TWILIO_FROM = '+15555550100';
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
  });

  afterAll(async () => {
    await app?.close();
    await storage?.close();
    if (smtp) {
      await new Promise<void>((resolve) => smtp.close(() => resolve()));
    }
    process.env.DATABASE_URL =
      'postgresql://postgres:postgres@127.0.0.1:5432/postgres';
    dropDisposableDatabase(DATABASE_NAME);
  });

  it('walks registration, pricing, uploads, moderation, and audit', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const password = 'StrongP@ssw0rd';

    await request(server)
      .post('/auth/register')
      .send(account('client_maya', 'client.maya@example.com', 'CLIENT'))
      .expect(201);
    await request(server)
      .post('/auth/register')
      .send(account('tech_maya', 'tech.maya@example.com', 'NAIL_TECH'))
      .expect(201);
    await waitFor(() => messages.length >= 2);

    const clientToken = tokenFrom(messages[0]);
    const techToken = tokenFrom(messages[1]);
    await request(server)
      .post('/auth/verify-email')
      .send({ token: clientToken })
      .expect(200);
    await request(server)
      .post('/auth/verify-email')
      .send({ token: techToken })
      .expect(200);

    const client = await request(server)
      .post('/auth/signin')
      .send({ username: 'client_maya', password })
      .expect(200);
    const tech = await request(server)
      .post('/auth/signin')
      .send({ username: 'tech_maya', password })
      .expect(200);
    const clientAccess = textField(client.body, 'accessToken');
    const clientRefresh = textField(client.body, 'refreshToken');
    const techAccess = textField(tech.body, 'accessToken');
    const techId = textField(record(tech.body, 'user'), 'id');

    const hidden = await request(server)
      .get('/nail-tech-profile')
      .query({ page: 1, limit: 20 })
      .expect(200);
    expect(JSON.stringify(hidden.body)).not.toContain(techId);

    await request(server)
      .post('/nail-tech-profile/create')
      .set('Authorization', `Bearer ${techAccess}`)
      .send({
        userId: techId,
        bio: 'Soft glam nails',
        yearOfExp: 6,
        ratingAvg: 0,
        bufferMinutes: 15,
        workingHours: { start: '09:00', end: '17:00' },
        businessName: 'Maya Nails',
      })
      .expect(201);

    const adminCreated = await request(server)
      .post('/auth/admins')
      .set('x-admin-provision-key', 'journey-provision-key')
      .send({
        username: 'admin_maya',
        password,
        email: 'admin.maya@example.com',
        phoneNumber: '+12025550103',
      })
      .expect(201);
    const adminSignIn = await request(server)
      .post('/auth/signin')
      .send({ username: 'admin_maya', password })
      .expect(200);
    const adminAccess = textField(adminSignIn.body, 'accessToken');
    const adminId = textField(adminCreated.body, 'id');

    await request(server)
      .get('/admin/users')
      .set('Authorization', `Bearer ${clientAccess}`)
      .expect(403);
    await request(server)
      .get('/admin/users')
      .set('Authorization', `Bearer ${adminAccess}`)
      .expect(200);

    await request(server)
      .post(`/admin/technicians/${techId}/approve`)
      .set('Authorization', `Bearer ${adminAccess}`)
      .send({ note: 'Portfolio is ready' })
      .expect(200);

    const listed = await request(server)
      .get('/nail-tech-profile')
      .query({ page: 1, limit: 20 })
      .expect(200);
    expect(JSON.stringify(listed.body)).toContain(techId);

    const catalog = await request(server)
      .post('/services/create')
      .set('Authorization', `Bearer ${adminAccess}`)
      .send({
        name: 'Gel manicure',
        description: 'Shape, color, and a glossy finish',
        durationMinutes: 60,
        price: 55,
        isActive: true,
      })
      .expect(201);
    const serviceId = textField(catalog.body, 'id');

    const offering = await request(server)
      .post('/services/technician')
      .set('Authorization', `Bearer ${techAccess}`)
      .send({ serviceId, price: 85, durationMinutes: 75 })
      .expect(201);
    const offeringId = textField(offering.body, 'id');

    const jpeg = await sampleJpeg();
    const uploaded = await request(server)
      .post(`/portfolio/${techId}/portfolio`)
      .set('Authorization', `Bearer ${techAccess}`)
      .attach('file', jpeg, 'design.jpg')
      .expect(201);
    const designId = textField(uploaded.body, 'id');
    expect((uploaded.body as { service: unknown }).service).toBeNull();
    expect(asArray(uploaded.body, 'photos').length).toBe(1);

    await request(server)
      .post(`/portfolio/${techId}/portfolio`)
      .set('Authorization', `Bearer ${clientAccess}`)
      .attach('file', jpeg, 'design.jpg')
      .expect(403);

    const linked = await request(server)
      .patch(`/portfolio/designs/${designId}/service`)
      .set('Authorization', `Bearer ${techAccess}`)
      .send({ technicianServiceId: offeringId })
      .expect(200);
    expect(textField(record(linked.body, 'service'), 'price')).toBe('85');

    const portfolio = await request(server)
      .get(`/portfolio/${techId}/portfolio`)
      .expect(200);
    const designs = asArray(portfolio.body);
    expect(textField(record(designs[0], 'service'), 'durationMinutes')).toBe(
      '75',
    );

    await request(server)
      .patch('/profiles/me/client')
      .set('Authorization', `Bearer ${clientAccess}`)
      .send({ fullName: 'Maya Client', nailPreferences: { colors: ['nude'] } })
      .expect(200);
    await request(server)
      .post('/profiles/me/client/favorites')
      .set('Authorization', `Bearer ${clientAccess}`)
      .send({ designId })
      .expect(200);

    const inspiration = await request(server)
      .post('/images/inspiration')
      .set('Authorization', `Bearer ${clientAccess}`)
      .attach('file', jpeg, 'idea.jpg')
      .expect(201);
    const inspirationId = textField(inspiration.body, 'id');
    await request(server)
      .get(`/images/${inspirationId}`)
      .set('Authorization', `Bearer ${techAccess}`)
      .expect(403);
    await request(server).get(`/images/${inspirationId}`).expect(401);
    await request(server)
      .get('/admin/users')
      .set('Authorization', `Bearer ${clientAccess}`)
      .expect(403);
    await request(server)
      .get('/admin/users')
      .set('Authorization', `Bearer ${techAccess}`)
      .expect(403);
    await request(server)
      .patch('/profiles/me/client')
      .set('Authorization', `Bearer ${techAccess}`)
      .send({ fullName: 'Not a client' })
      .expect(403);

    await request(server)
      .post('/design-reports')
      .set('Authorization', `Bearer ${clientAccess}`)
      .send({
        designId,
        reason: 'This photo is not a nail design.',
      })
      .expect(201);
    const reports = await request(server)
      .get('/admin/design-reports')
      .set('Authorization', `Bearer ${adminAccess}`)
      .expect(200);
    const reportId = textField(asArray(reports.body, 'data')[0], 'id');
    await request(server)
      .post(`/admin/design-reports/${reportId}/dismiss`)
      .set('Authorization', `Bearer ${adminAccess}`)
      .expect(200);

    const secondUpload = await request(server)
      .post(`/portfolio/${techId}/portfolio`)
      .set('Authorization', `Bearer ${techAccess}`)
      .attach('file', jpeg, 'second.jpg')
      .expect(201);
    const secondDesignId = textField(secondUpload.body, 'id');
    const secondReport = await request(server)
      .post('/design-reports')
      .set('Authorization', `Bearer ${clientAccess}`)
      .send({
        designId: secondDesignId,
        reason: 'This photo is not a nail design.',
      })
      .expect(201);
    await request(server)
      .post(
        `/admin/design-reports/${textField(secondReport.body, 'id')}/remove`,
      )
      .set('Authorization', `Bearer ${adminAccess}`)
      .expect(200);
    const remainingReports = await request(server)
      .get('/admin/design-reports')
      .set('Authorization', `Bearer ${adminAccess}`)
      .expect(200);
    const removedRow = asArray(remainingReports.body, 'data').find(
      (row) => textField(row, 'portfolioImageId') === secondDesignId,
    );
    expect(textField(removedRow, 'status')).toBe('REMOVED');
    expect(record(removedRow).designAvailable).toBe(false);
    expect(textField(removedRow, 'designUrl').length).toBeGreaterThan(0);

    const category = await request(server)
      .post('/admin/service-categories')
      .set('Authorization', `Bearer ${adminAccess}`)
      .send({ name: 'Gel', description: 'Gel manicures' })
      .expect(201);
    await request(server)
      .patch(`/admin/services/${serviceId}/category`)
      .set('Authorization', `Bearer ${adminAccess}`)
      .send({ categoryId: textField(category.body, 'id') })
      .expect(200);

    await request(server)
      .patch(`/auth/users/${techId}/technician-status`)
      .set('Authorization', `Bearer ${adminAccess}`)
      .send({ status: 'APPROVED' })
      .expect(200);

    const audits = await request(server)
      .get('/admin/audit-logs')
      .query({ limit: 50 })
      .set('Authorization', `Bearer ${adminAccess}`)
      .expect(200);
    const actions = asArray(audits.body, 'data').map((row) =>
      textField(row, 'action'),
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        'ADMIN_PROVISIONED',
        'TECHNICIAN_APPROVED',
        'DESIGN_REPORT_DISMISSED',
        'DESIGN_REMOVED',
        'CATEGORY_CREATED',
      ]),
    );
    expect(
      actions.filter((action) => action === 'TECHNICIAN_APPROVED'),
    ).toHaveLength(2);
    const provisioned = asArray(audits.body, 'data').find(
      (row) => textField(row, 'action') === 'ADMIN_PROVISIONED',
    );
    expect(textField(provisioned, 'actorId')).toBe(adminId);
    expect(textField(provisioned, 'actorUsername')).toBe('admin_maya');
    expect(textField(provisioned, 'actorName')).toBe('admin_maya');
    const approvedTech = asArray(audits.body, 'data').find(
      (row) =>
        textField(row, 'action') === 'TECHNICIAN_APPROVED' &&
        textField(row, 'targetUserId') === techId,
    );
    expect(textField(approvedTech, 'actorUsername')).toBe('admin_maya');
    expect(textField(approvedTech, 'targetUsername')).toBe('tech_maya');
    expect(textField(approvedTech, 'targetName')).toBe('Maya Nails');

    await request(server)
      .post('/auth/logout')
      .send({ refreshToken: clientRefresh })
      .expect(204);
    await request(server)
      .post('/auth/refresh')
      .send({ refreshToken: clientRefresh })
      .expect(401);

    const beforeReset = messages.length;
    await request(server)
      .post('/auth/forgot-password')
      .send({ email: 'client.maya@example.com' })
      .expect(204);
    await waitFor(() => messages.length > beforeReset);
    const resetToken = tokenFrom(messages[messages.length - 1]);
    await request(server)
      .post('/auth/reset-password')
      .send({ token: resetToken, password: 'NewP@ssw0rd1' })
      .expect(204);
    await request(server)
      .post('/auth/signin')
      .send({ username: 'client_maya', password })
      .expect(401);
    await request(server)
      .post('/auth/signin')
      .send({ username: 'client_maya', password: 'NewP@ssw0rd1' })
      .expect(200);

    const reminder = new Queue('reminderQueue', {
      connection: { url: 'redis://127.0.0.1:6379' },
    });
    const cancel = new Queue('autoCancel', {
      connection: { url: 'redis://127.0.0.1:6379' },
    });
    const reminderJob = await reminder.add('probe', {
      appointmentId: '00000000-0000-4000-8000-000000000099',
    });
    const cancelJob = await cancel.add('probe', {
      appointmentId: '00000000-0000-4000-8000-000000000098',
    });
    expect(await waitForState(reminderJob)).toBe('completed');
    expect(await waitForState(cancelJob)).toBe('completed');
    await reminder.close();
    await cancel.close();
  });
});

function account(
  username: string,
  email: string,
  role: 'CLIENT' | 'NAIL_TECH',
) {
  const phone = role === 'CLIENT' ? '+12025550101' : '+12025550102';
  return {
    username,
    password: 'StrongP@ssw0rd',
    email,
    phoneNumber: phone,
    role,
  };
}

function listenSmtp(
  messages: string[],
  capture: (server: Server) => void,
): Promise<number> {
  const server = createServer((socket) => {
    let collecting = false;
    let buffer = '';
    const takeMessage = () => {
      const end = buffer.indexOf('\r\n.\r\n');
      if (end === -1) return false;
      messages.push(buffer.slice(0, end).replace(/\r\n/g, '\n'));
      buffer = buffer.slice(end + 5);
      collecting = false;
      socket.write('250 queued\r\n');
      return true;
    };
    socket.write('220 localhost ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      for (;;) {
        if (collecting) {
          if (!takeMessage()) return;
          continue;
        }
        const nl = buffer.indexOf('\r\n');
        if (nl === -1) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        const command = line.toUpperCase();
        if (command.startsWith('EHLO') || command.startsWith('HELO')) {
          socket.write('250-localhost\r\n250 OK\r\n');
        } else if (command === 'DATA') {
          collecting = true;
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (command.startsWith('QUIT')) {
          socket.write('221 bye\r\n');
        } else {
          socket.write('250 OK\r\n');
        }
      }
    });
  });
  capture(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('SMTP test server did not bind');
      }
      resolve(address.port);
    });
  });
}

function tokenFrom(message: string): string {
  const decoded = message
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
  const match = decoded.match(/token=([A-Za-z0-9_-]+)/);
  if (!match?.[1]) throw new Error('SMTP message did not include a token');
  return match[1];
}

function record(value: unknown, key?: string): Record<string, unknown> {
  const source =
    key === undefined ? value : (value as Record<string, unknown>)[key];
  if (typeof source !== 'object' || source === null) {
    throw new Error('Expected an object');
  }
  return source as Record<string, unknown>;
}

function textField(value: unknown, key: string): string {
  const field = (value as Record<string, unknown>)[key];
  if (typeof field === 'number') return String(field);
  if (typeof field !== 'string') throw new Error(`Missing ${key}`);
  return field;
}

function asArray(value: unknown, key?: string): Record<string, unknown>[] {
  const source =
    key === undefined ? value : (value as Record<string, unknown>)[key];
  if (!Array.isArray(source)) throw new Error('Expected an array');
  return source as Record<string, unknown>[];
}

async function sampleJpeg(): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  return sharp({
    create: {
      width: 32,
      height: 24,
      channels: 3,
      background: { r: 180, g: 40, b: 90 },
    },
  })
    .jpeg()
    .toBuffer();
}

async function waitFor(ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 5000) {
      throw new Error('Timed out waiting for SMTP');
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function waitForState(job: {
  getState: () => Promise<string>;
}): Promise<string> {
  const started = Date.now();
  let state = '';
  while (Date.now() - started < 10000) {
    state = await job.getState();
    if (state === 'completed' || state === 'failed') return state;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return state;
}
