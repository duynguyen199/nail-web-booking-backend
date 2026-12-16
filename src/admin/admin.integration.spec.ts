import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import request from 'supertest';
import { AdminModule } from 'src/admin/admin.module';
import { MailService, type OutboundMail } from 'src/auth/mail.service';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const DATABASE_NAME = 'nail_test_admin_api';
const SERVICE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const DESIGN_KEEP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const DESIGN_REMOVE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';

@Module({ imports: [AdminModule] })
class AdminTestModule {}

describe('Admin integration', () => {
  const sent: OutboundMail[] = [];
  let app: INestApplication;
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let client: Session;
  let other: Session;
  let tech: Session;
  let admin: Session;

  beforeAll(async () => {
    const databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = 'admin-integration-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.ADMIN_PROVISION_KEY = 'admin-provision-key';
    process.env.ADMIN_DEFAULT_PAGE_LIMIT = '20';
    process.env.ADMIN_MAX_PAGE_LIMIT = '100';
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';
    delete process.env.S3_ENDPOINT;
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AdminTestModule],
    })
      .overrideProvider(MailService)
      .useValue({
        send: (message: OutboundMail) => {
          sent.push(message);
          return Promise.resolve();
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    remember(app);
    const server = http();
    client = await registerAndSignIn(server, sent, 'client_admin', 'CLIENT');
    other = await registerAndSignIn(server, sent, 'other_admin', 'CLIENT');
    tech = await registerAndSignIn(server, sent, 'tech_admin', 'NAIL_TECH');
    const provisioned = await request(server)
      .post('/auth/admins')
      .set('x-admin-provision-key', 'admin-provision-key')
      .send({
        username: 'studio_admin',
        email: 'studio_admin@example.com',
        password: 'StrongP@ssw0rd',
        phoneNumber: '+12025550199',
      })
      .expect(201);
    const signedIn = await request(server)
      .post('/auth/signin')
      .send({ username: 'studio_admin', password: 'StrongP@ssw0rd' })
      .expect(200);
    admin = {
      accessToken: textField(signedIn, 'accessToken'),
      userId: textField(provisioned, 'id'),
    };
    execFileSync('psql', [
      databaseUrl,
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `
        INSERT INTO "Service" (
          id, name, description, "durationMinutes", price, "isActive", "createdAt", "updatedAt"
        ) VALUES (
          '${SERVICE_ID}', 'Gel admin', 'Gel', 60, 40, true, NOW(), NOW()
        );
        INSERT INTO "PortfolioImage" (id, "techId", key, url)
        VALUES
          ('${DESIGN_KEEP}', '${tech.userId}', 'portfolio/keep.jpg', 'https://example.com/keep.jpg'),
          ('${DESIGN_REMOVE}', '${tech.userId}', 'portfolio/remove.jpg', 'https://example.com/remove.jpg');
      `,
    ]);
  }, 120000);

  afterAll(async () => {
    await app?.close();
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
    dropDisposableDatabase(DATABASE_NAME);
  });

  it('allows only an admin to list users', async () => {
    const server = http();
    await request(server).get('/admin/users').expect(401);
    await request(server)
      .get('/admin/users')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(403);
    await request(server)
      .get('/admin/users')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(403);
    await request(server)
      .post(`/admin/technicians/${tech.userId}/approve`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({})
      .expect(403);

    const approved = await request(server)
      .post(`/admin/technicians/${tech.userId}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ note: 'Application matches the portfolio' })
      .expect(200);
    expect(textField(approved, 'technicianStatus')).toBe('APPROVED');
    await request(server)
      .get('/admin/users')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(403);

    const listed = await request(server)
      .get('/admin/users')
      .query({ q: 'client_admin', limit: 1, page: 1 })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const body = responseBody(listed);
    expect(body.total).toBe(1);
    expect(JSON.stringify(body)).toContain('client_admin');
    expect(JSON.stringify(body)).not.toContain('StrongP@ssw0rd');
    await request(server)
      .post(`/admin/technicians/${client.userId}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({})
      .expect(400);
    await request(server)
      .post(`/admin/users/${admin.userId}/suspend`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({})
      .expect(403);
  });

  it('suspends and reactivates an account', async () => {
    const server = http();
    await request(server)
      .post(`/admin/users/${other.userId}/suspend`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ note: 'Chargeback review' })
      .expect(200);
    await request(server)
      .post('/auth/signin')
      .send({ username: 'other_admin', password: 'StrongP@ssw0rd' })
      .expect(403);
    await request(server)
      .post(`/admin/users/${other.userId}/reactivate`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({})
      .expect(200);
    await request(server)
      .post('/auth/signin')
      .send({ username: 'other_admin', password: 'StrongP@ssw0rd' })
      .expect(200);
  });

  it('creates a category and assigns it to an existing service', async () => {
    const server = http();
    await request(server)
      .post('/admin/service-categories')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({ name: 'Gel' })
      .expect(403);
    const created = await request(server)
      .post('/admin/service-categories')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ name: 'Gel', description: 'Gel services' })
      .expect(201);
    const categoryId = textField(created, 'id');
    await request(server)
      .patch(`/admin/services/${SERVICE_ID}/category`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ categoryId })
      .expect(200);
    await request(server)
      .delete(`/admin/service-categories/${categoryId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(409);
    await request(server)
      .patch(`/admin/services/${SERVICE_ID}/category`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ categoryId: null })
      .expect(200);
    await request(server)
      .delete(`/admin/service-categories/${categoryId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
  });

  it('moderates reports and writes an audit log', async () => {
    const server = http();
    await request(server)
      .post('/design-reports')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({
        designId: DESIGN_KEEP,
        reason: 'This is my own portfolio photo.',
      })
      .expect(403);
    const kept = await request(server)
      .post('/design-reports')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({
        designId: DESIGN_KEEP,
        reason: 'This photo is not a nail design.',
      })
      .expect(201);
    await request(server)
      .post(`/admin/design-reports/${textField(kept, 'id')}/dismiss`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(403);
    await request(server)
      .post(`/admin/design-reports/${textField(kept, 'id')}/dismiss`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    const removed = await request(server)
      .post('/design-reports')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({
        designId: DESIGN_REMOVE,
        reason: 'This photo is not a nail design.',
      })
      .expect(201);
    await request(server)
      .get('/admin/design-reports')
      .query({ status: 'OPEN' })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    await request(server)
      .post(`/admin/design-reports/${textField(removed, 'id')}/remove`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    const remaining = execFileSync(
      'psql',
      [
        process.env.DATABASE_URL ?? '',
        '-t',
        '-A',
        '-c',
        `SELECT COUNT(*) FROM "PortfolioImage" WHERE id = '${DESIGN_KEEP}'`,
      ],
      { encoding: 'utf8' },
    ).trim();
    const gone = execFileSync(
      'psql',
      [
        process.env.DATABASE_URL ?? '',
        '-t',
        '-A',
        '-c',
        `SELECT COUNT(*) FROM "PortfolioImage" WHERE id = '${DESIGN_REMOVE}'`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(remaining).toBe('1');
    expect(gone).toBe('0');

    const afterRemoval = await request(server)
      .get('/admin/design-reports')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const removedReport = asRecords(afterRemoval).find(
      (row) => stringField(row, 'portfolioImageId') === DESIGN_REMOVE,
    );
    expect(removedReport).toBeDefined();
    expect(stringField(removedReport, 'status')).toBe('REMOVED');
    expect(stringField(removedReport, 'designUrl')).toBe(
      'https://example.com/remove.jpg',
    );
    expect(removedReport?.designAvailable).toBe(false);

    execFileSync('psql', [
      process.env.DATABASE_URL ?? '',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `
        INSERT INTO "ClientProfile" (id, "userId", "fullName", "updatedAt")
        VALUES ('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', '${admin.userId}', 'Studio Admin', NOW())
        ON CONFLICT ("userId") DO UPDATE SET "fullName" = EXCLUDED."fullName";
        INSERT INTO "NailTechProfile" (
          id, "userId", "workingHours", "businessName", "updatedAt"
        ) VALUES (
          'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
          '${tech.userId}',
          '{"start":"09:00","end":"17:00"}',
          'North Studio',
          NOW()
        )
        ON CONFLICT ("userId") DO UPDATE SET "businessName" = EXCLUDED."businessName";
      `,
    ]);

    await request(server)
      .get('/admin/audit-logs')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(403);
    const audit = await request(server)
      .get('/admin/audit-logs')
      .query({ action: 'DESIGN_REMOVED' })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const auditBody = responseBody(audit);
    expect(JSON.stringify(auditBody)).toContain('DESIGN_REMOVED');
    expect(JSON.stringify(auditBody)).toContain(DESIGN_REMOVE);
    const entry = asRecords(audit).find(
      (row) => stringField(row, 'action') === 'DESIGN_REMOVED',
    );
    expect(stringField(entry, 'actorId')).toBe(admin.userId);
    expect(stringField(entry, 'actorUsername')).toBe('studio_admin');
    expect(stringField(entry, 'actorName')).toBe('Studio Admin');
    expect(stringField(entry, 'targetUserId')).toBe(tech.userId);
    expect(stringField(entry, 'targetUsername')).toBe('tech_admin');
    expect(stringField(entry, 'targetName')).toBe('North Studio');
  });

  it('keeps audit history after the acting administrator is deleted', async () => {
    const server = http();
    const target = await registerAndSignIn(
      server,
      sent,
      'audit_target',
      'CLIENT',
    );
    const provisioned = await request(server)
      .post('/auth/admins')
      .set('x-admin-provision-key', 'admin-provision-key')
      .send({
        username: 'history_admin',
        email: 'history_admin@example.com',
        password: 'StrongP@ssw0rd',
        phoneNumber: '+12025550188',
      })
      .expect(201);
    const signedIn = await request(server)
      .post('/auth/signin')
      .send({ username: 'history_admin', password: 'StrongP@ssw0rd' })
      .expect(200);
    const history = {
      accessToken: textField(signedIn, 'accessToken'),
      userId: textField(provisioned, 'id'),
    };
    await request(server)
      .post(`/admin/users/${target.userId}/suspend`)
      .set('Authorization', `Bearer ${history.accessToken}`)
      .send({ note: 'Retention check' })
      .expect(200);

    execFileSync('psql', [
      process.env.DATABASE_URL ?? '',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `DELETE FROM "User" WHERE id = '${history.userId}'`,
    ]);
    const stored = execFileSync(
      'psql',
      [
        process.env.DATABASE_URL ?? '',
        '-t',
        '-A',
        '-c',
        `SELECT "recordedActorId" || '|' || COALESCE("actorId", '') || '|' || "actorUsername" || '|' || "actorName" || '|' || action || '|' || COALESCE("targetUserId", '') || '|' || COALESCE("targetUsername", '') || '|' || ("createdAt" IS NOT NULL) FROM "AdminAuditLog" WHERE action = 'ACCOUNT_SUSPENDED' AND "recordedActorId" = '${history.userId}'`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(stored).toBe(
      `${history.userId}||history_admin|history_admin|ACCOUNT_SUSPENDED|${target.userId}|audit_target|true`,
    );

    const listed = await request(server)
      .get('/admin/audit-logs')
      .query({ action: 'ACCOUNT_SUSPENDED' })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const entry = asRecords(listed).find(
      (row) => stringField(row, 'actorId') === history.userId,
    );
    expect(stringField(entry, 'actorUsername')).toBe('history_admin');
    expect(stringField(entry, 'actorName')).toBe('history_admin');
    expect(stringField(entry, 'action')).toBe('ACCOUNT_SUSPENDED');
    expect(stringField(entry, 'targetUserId')).toBe(target.userId);
    expect(stringField(entry, 'targetUsername')).toBe('audit_target');
    expect(stringField(entry, 'createdAt').length).toBeGreaterThan(0);
    expect(stringField(entry, 'targetId')).toBe(target.userId);
  });
});

interface Session {
  accessToken: string;
  userId: string;
}

function http(): Parameters<typeof request>[0] {
  if (!appRef) throw new Error('App is not started');
  return appRef.getHttpServer() as Parameters<typeof request>[0];
}

let appRef: INestApplication | undefined;

function remember(app: INestApplication): void {
  appRef = app;
}

function responseBody(response: unknown): Record<string, unknown> {
  if (
    typeof response !== 'object' ||
    response === null ||
    !('body' in response)
  ) {
    throw new Error('Expected an HTTP response');
  }
  const body: unknown = response.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error('Expected a JSON object');
  }
  const record: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) record[key] = value;
  return record;
}

function textField(response: unknown, key: string): string {
  const value = responseBody(response)[key];
  if (typeof value !== 'string')
    throw new Error(`Expected ${key} to be a string`);
  return value;
}

function asRecords(response: unknown): Record<string, unknown>[] {
  const data = responseBody(response).data;
  if (!Array.isArray(data)) throw new Error('Expected a data array');
  return data.flatMap((item: unknown) => {
    if (!isRecord(item)) return [];
    const record: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(item)) record[key] = value;
    return [record];
  });
}

function stringField(
  record: Record<string, unknown> | undefined,
  key: string,
): string {
  const value = record?.[key];
  if (typeof value !== 'string') {
    throw new Error(`Expected ${key} to be a string`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function account(username: string) {
  return {
    username,
    email: `${username}@example.com`,
    password: 'StrongP@ssw0rd',
    phoneNumber: '+12025550123',
  };
}

async function registerAndSignIn(
  server: Parameters<typeof request>[0],
  sentMail: OutboundMail[],
  username: string,
  role: 'CLIENT' | 'NAIL_TECH',
): Promise<Session> {
  const before = sentMail.length;
  const created = await request(server)
    .post('/auth/register')
    .send({ ...account(username), role })
    .expect(201);
  await request(server)
    .post('/auth/verify-email')
    .send({ token: tokenFrom(sentMail[before].text) })
    .expect(200);
  const signedIn = await request(server)
    .post('/auth/signin')
    .send({ username, password: 'StrongP@ssw0rd' })
    .expect(200);
  return {
    accessToken: textField(signedIn, 'accessToken'),
    userId: textField(created, 'id'),
  };
}

function tokenFrom(value: string): string {
  const match = value.match(/token=([A-Za-z0-9_-]+)/);
  if (!match?.[1]) throw new Error('email did not include a token');
  return match[1];
}
