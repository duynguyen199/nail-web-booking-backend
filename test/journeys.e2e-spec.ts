import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MailService, type OutboundMail } from '../src/auth/mail.service';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from '../src/testing/isolated-database';

jest.setTimeout(120000);

describe('client, technician, and administrator journeys (e2e)', () => {
  const sent: OutboundMail[] = [];
  const databaseName = 'nail_test_e2e_journeys';
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let app: INestApplication;
  let databaseUrl = '';

  beforeAll(async () => {
    databaseUrl = recreateDisposableDatabase(databaseName);
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = 'e2e-journey-secret-value';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.ADMIN_PROVISION_KEY = 'e2e-provision-key';
    process.env.ADMIN_MFA_REQUIRED = 'false';
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';
    process.env.ALLOWED_ORIGINS = 'http://localhost:5173';
    process.env.REDIS_URL ??= 'redis://127.0.0.1:6379';
    delete process.env.SMTP_HOST;
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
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
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      restoreDatabaseUrl(originalDatabaseUrl);
      dropDisposableDatabase(databaseName);
    }
  });

  function server() {
    return app.getHttpServer() as Parameters<typeof request>[0];
  }

  it('walks registration, approval, ownership, and suspension', async () => {
    const http = server();
    const client = await request(http)
      .post('/auth/register')
      .send(account('e2e_client', 'e2e.client@example.com', 'CLIENT'))
      .expect(201);
    const tech = await request(http)
      .post('/auth/register')
      .send(account('e2e_tech', 'e2e.tech@example.com', 'NAIL_TECH'))
      .expect(201);
    await request(http)
      .post('/auth/verify-email')
      .send({ token: tokenFrom(sent[0].text) })
      .expect(200);
    await request(http)
      .post('/auth/verify-email')
      .send({ token: tokenFrom(sent[1].text) })
      .expect(200);

    const clientSignIn = await request(http)
      .post('/auth/signin')
      .send({ username: 'e2e_client', password: 'StrongP@ssw0rd' })
      .expect(200);
    const techSignIn = await request(http)
      .post('/auth/signin')
      .send({ username: 'e2e_tech', password: 'StrongP@ssw0rd' })
      .expect(200);
    const clientAccess = text(clientSignIn.body, 'accessToken');
    const techAccess = text(techSignIn.body, 'accessToken');
    const clientRefresh = text(clientSignIn.body, 'refreshToken');

    await request(http)
      .patch('/profiles/me/client')
      .set('Authorization', `Bearer ${clientAccess}`)
      .send({ fullName: 'E2E Client' })
      .expect(200);
    await request(http)
      .patch('/profiles/me/client')
      .set('Authorization', `Bearer ${techAccess}`)
      .send({ fullName: 'Not allowed' })
      .expect(403);

    await request(http)
      .post('/auth/admins')
      .set('x-admin-provision-key', 'e2e-provision-key')
      .send({
        username: 'e2e_admin',
        email: 'e2e.admin@example.com',
        password: 'StrongP@ssw0rd',
        phoneNumber: '+12025550183',
      })
      .expect(201);
    const adminSignIn = await request(http)
      .post('/auth/signin')
      .send({ username: 'e2e_admin', password: 'StrongP@ssw0rd' })
      .expect(200);
    const adminAccess = text(adminSignIn.body, 'accessToken');

    await request(http)
      .get('/admin/users')
      .set('Authorization', `Bearer ${clientAccess}`)
      .expect(403);
    await request(http)
      .get('/admin/users')
      .set('Authorization', `Bearer ${techAccess}`)
      .expect(403);
    await request(http)
      .patch(`/auth/users/${text(tech.body, 'id')}/technician-status`)
      .set('Authorization', `Bearer ${adminAccess}`)
      .send({ status: 'APPROVED' })
      .expect(200);
    const users = await request(http)
      .get('/admin/users')
      .set('Authorization', `Bearer ${adminAccess}`)
      .expect(200);
    expect(JSON.stringify(users.body)).toContain('e2e_client');

    const rotated = await request(http)
      .post('/auth/refresh')
      .send({ refreshToken: clientRefresh })
      .expect(200);
    expect(text(rotated.body, 'refreshToken')).not.toBe(clientRefresh);
    await request(http)
      .post('/auth/refresh')
      .send({ refreshToken: clientRefresh })
      .expect(401);

    await request(http)
      .patch(`/auth/users/${text(client.body, 'id')}/account-status`)
      .set('Authorization', `Bearer ${adminAccess}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);
    await request(http)
      .get('/auth/me')
      .set('Authorization', `Bearer ${text(rotated.body, 'accessToken')}`)
      .expect(403);
    await request(http)
      .post('/auth/signin')
      .send({ username: 'e2e_client', password: 'StrongP@ssw0rd' })
      .expect(403);
  });
});

function restoreDatabaseUrl(original: string | undefined): void {
  if (original === undefined) {
    process.env.DATABASE_URL =
      'postgresql://postgres:postgres@127.0.0.1:5432/postgres';
  } else {
    process.env.DATABASE_URL = original;
  }
}

function account(username: string, email: string, role: string) {
  return {
    username,
    email,
    password: 'StrongP@ssw0rd',
    phoneNumber: '+12025550180',
    role,
  };
}

function tokenFrom(text: string): string {
  const match = text.match(/token=([A-Za-z0-9_-]+)/);
  if (!match?.[1])
    throw new Error('verification message did not include a token');
  return match[1];
}

function text(body: unknown, key: string): string {
  if (typeof body !== 'object' || body === null || !(key in body)) {
    throw new Error(`Missing ${key}`);
  }
  const value = (body as Record<string, unknown>)[key];
  if (typeof value !== 'string') throw new Error(`Missing ${key}`);
  return value;
}
