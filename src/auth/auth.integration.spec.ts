import {
  Controller,
  Get,
  INestApplication,
  Module,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import request from 'supertest';
import { PrismaModule } from 'src/prisma/prisma.module';
import { AuthModule } from './auth.module';
import { MailService, type OutboundMail } from './mail.service';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const DATABASE_NAME = 'nail_test_auth_api';

@Controller('permissions')
class PermissionProbeController {
  @Get('client')
  @UseGuards(RolesGuard)
  @Roles('CLIENT')
  clientRoute(): { ok: true } {
    return { ok: true };
  }

  @Get('tech')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH')
  techRoute(): { ok: true } {
    return { ok: true };
  }

  @Get('admin')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  adminRoute(): { ok: true } {
    return { ok: true };
  }
}

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [PermissionProbeController],
})
class AuthTestModule {}

describe('Auth integration', () => {
  const sent: OutboundMail[] = [];
  let app: INestApplication;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    const databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = 'integration-test-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.ADMIN_PROVISION_KEY = 'integration-provision-key';
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });

    const mail: Pick<MailService, 'send'> = {
      send: (message) => {
        sent.push(message);
        return Promise.resolve();
      },
    };
    const moduleRef = await Test.createTestingModule({
      imports: [AuthTestModule],
    })
      .overrideProvider(MailService)
      .useValue(mail)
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

  beforeEach(() => {
    sent.length = 0;
  });

  it('registers, verifies, signs in, resets a password, and logs out', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    await request(server)
      .post('/auth/register')
      .send({ ...account('client_one', 'client@example.com'), role: 'ADMIN' })
      .expect(400);

    const created = await request(server)
      .post('/auth/register')
      .send({ ...account('client_one', 'client@example.com'), role: 'CLIENT' })
      .expect(201);
    expect(responseRecord(created).emailVerified).toBe(false);
    expect(responseRecord(created).password).toBeUndefined();

    await request(server)
      .post('/auth/signin')
      .send({ username: 'client_one', password: 'StrongP@ssw0rd' })
      .expect(403);

    await request(server)
      .post('/auth/verify-email')
      .send({ token: tokenFrom(sent[0].text) })
      .expect(200);

    const byUsername = await request(server)
      .post('/auth/signin')
      .send({ username: 'client_one', password: 'StrongP@ssw0rd' })
      .expect(200);
    const byEmail = await request(server)
      .post('/auth/signin')
      .send({ username: 'client@example.com', password: 'StrongP@ssw0rd' })
      .expect(200);
    expect(textField(byUsername, 'refreshToken')).not.toBe(
      textField(byEmail, 'refreshToken'),
    );

    await request(server)
      .post('/auth/signin')
      .send({ username: 'client_one', password: 'WrongP@ssw0rd' })
      .expect(401);

    const me = await request(server)
      .get('/auth/me')
      .set('Authorization', `Bearer ${textField(byUsername, 'accessToken')}`)
      .expect(200);
    expect(responseRecord(me).email).toBe('client@example.com');
    expect(responseRecord(me).password).toBeUndefined();

    await request(server)
      .patch('/auth/me')
      .set('Authorization', `Bearer ${textField(byUsername, 'accessToken')}`)
      .send({ role: 'ADMIN' })
      .expect(400);

    await request(server)
      .patch('/auth/me')
      .set('Authorization', `Bearer ${textField(byUsername, 'accessToken')}`)
      .send({ avatarUrl: 'https://example.com/face.jpg' })
      .expect(200);

    await request(server)
      .post('/auth/logout')
      .send({ refreshToken: textField(byUsername, 'refreshToken') })
      .expect(204);
    await request(server)
      .post('/auth/refresh')
      .send({ refreshToken: textField(byUsername, 'refreshToken') })
      .expect(401);

    await request(server)
      .post('/auth/logout-all')
      .set('Authorization', `Bearer ${textField(byEmail, 'accessToken')}`)
      .expect(204);
    await request(server)
      .post('/auth/refresh')
      .send({ refreshToken: textField(byEmail, 'refreshToken') })
      .expect(401);

    sent.length = 0;
    await request(server)
      .post('/auth/forgot-password')
      .send({ email: 'client@example.com' })
      .expect(204);
    await request(server)
      .post('/auth/reset-password')
      .send({ token: tokenFrom(sent[0].text), password: 'NewP@ssw0rd1' })
      .expect(204);
    await request(server)
      .post('/auth/signin')
      .send({ username: 'client_one', password: 'StrongP@ssw0rd' })
      .expect(401);
    await request(server)
      .post('/auth/signin')
      .send({ username: 'client_one', password: 'NewP@ssw0rd1' })
      .expect(200);
  });

  it('enforces client, technician, and admin permissions', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const tech = await registerAndVerify(
      server,
      sent,
      'tech_one',
      'tech@example.com',
      'NAIL_TECH',
    );
    const client = await registerAndVerify(
      server,
      sent,
      'client_two',
      'client.two@example.com',
      'CLIENT',
    );

    await request(server)
      .post('/auth/admins')
      .set('x-admin-provision-key', 'wrong-provision-key')
      .send(account('admin_one', 'admin@example.com'))
      .expect(403);
    const adminUser = await request(server)
      .post('/auth/admins')
      .set('x-admin-provision-key', 'integration-provision-key')
      .send(account('admin_one', 'admin@example.com'))
      .expect(201);
    const admin = await request(server)
      .post('/auth/signin')
      .send({ username: 'admin_one', password: 'StrongP@ssw0rd' })
      .expect(200);

    await request(server)
      .get('/permissions/tech')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(403);
    await request(server)
      .get('/permissions/admin')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(403);
    await request(server)
      .get('/permissions/client')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);
    await request(server)
      .get('/permissions/admin')
      .set('Authorization', `Bearer ${textField(admin, 'accessToken')}`)
      .expect(200);
    await request(server)
      .get('/permissions/client')
      .set('Authorization', `Bearer ${textField(admin, 'accessToken')}`)
      .expect(403);
    await request(server)
      .post('/auth/admin-only')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(403);

    await request(server)
      .patch(`/auth/users/${textField(adminUser, 'id')}/role`)
      .set('Authorization', `Bearer ${textField(admin, 'accessToken')}`)
      .send({ role: 'CLIENT' })
      .expect(403);
    await request(server)
      .patch(`/auth/users/${tech.userId}/role`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ role: 'ADMIN' })
      .expect(403);

    const approved = await request(server)
      .patch(`/auth/users/${tech.userId}/technician-status`)
      .set('Authorization', `Bearer ${textField(admin, 'accessToken')}`)
      .send({ status: 'APPROVED' })
      .expect(200);
    expect(responseRecord(approved).technicianStatus).toBe('APPROVED');

    const techAgain = await request(server)
      .post('/auth/signin')
      .send({ username: 'tech_one', password: 'StrongP@ssw0rd' })
      .expect(200);
    await request(server)
      .get('/permissions/tech')
      .set('Authorization', `Bearer ${textField(techAgain, 'accessToken')}`)
      .expect(200);

    await request(server)
      .patch(`/auth/users/${tech.userId}/account-status`)
      .set('Authorization', `Bearer ${textField(admin, 'accessToken')}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);
    await request(server)
      .post('/auth/signin')
      .send({ username: 'tech_one', password: 'StrongP@ssw0rd' })
      .expect(403);
    await request(server)
      .get('/permissions/tech')
      .set('Authorization', `Bearer ${textField(techAgain, 'accessToken')}`)
      .expect(403);
  });
});

function account(username: string, email: string) {
  return {
    username,
    email,
    password: 'StrongP@ssw0rd',
    phoneNumber: '+12025550123',
  };
}

function responseRecord(response: unknown): Record<string, unknown> {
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
  return body as Record<string, unknown>;
}

function textField(response: unknown, key: string): string {
  const value = responseRecord(response)[key];
  if (typeof value !== 'string') {
    throw new Error(`Expected ${key} to be a string`);
  }
  return value;
}

function tokenFrom(text: string): string {
  const match = text.match(/token=([A-Za-z0-9_-]+)/);
  if (!match?.[1]) {
    throw new Error('email did not include a token');
  }
  return match[1];
}

async function registerAndVerify(
  server: Parameters<typeof request>[0],
  sent: OutboundMail[],
  username: string,
  email: string,
  role: 'CLIENT' | 'NAIL_TECH',
): Promise<{ accessToken: string; userId: string }> {
  const before = sent.length;
  const created = await request(server)
    .post('/auth/register')
    .send({ ...account(username, email), role })
    .expect(201);
  const userId = textField(created, 'id');
  await request(server)
    .post('/auth/verify-email')
    .send({ token: tokenFrom(sent[before].text) })
    .expect(200);
  const signedIn = await request(server)
    .post('/auth/signin')
    .send({ username, password: 'StrongP@ssw0rd' })
    .expect(200);
  return {
    accessToken: textField(signedIn, 'accessToken'),
    userId,
  };
}
