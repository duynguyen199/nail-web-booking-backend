import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import request from 'supertest';
import { MailService, type OutboundMail } from 'src/auth/mail.service';
import { NailTechProfileModule } from 'src/nail-tech-profile/nail-tech-profile.module';
import { ProfilesModule } from './profiles.module';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const DATABASE_NAME = 'nail_test_profile_api';

@Module({
  imports: [ProfilesModule, NailTechProfileModule],
})
class ProfileTestModule {}

describe('Profile integration', () => {
  const sent: OutboundMail[] = [];
  let app: INestApplication;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    const databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = 'profile-integration-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.ADMIN_PROVISION_KEY = 'profile-provision-key';
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    const moduleRef = await Test.createTestingModule({
      imports: [ProfileTestModule],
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

  it('updates a client profile and favorites an existing design', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const client = await registerAndSignIn(
      server,
      sent,
      'client_one',
      'CLIENT',
    );
    const tech = await registerAndSignIn(server, sent, 'tech_one', 'NAIL_TECH');
    const created = await request(server)
      .post('/nail-tech-profile/create')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({
        userId: tech.userId,
        yearOfExp: 6,
        ratingAvg: 0,
        bufferMinutes: 15,
        workingHours: { monday: ['09:00-17:00'] },
        businessName: 'Existing Studio',
      })
      .expect(201);
    expect(responseRecord(created).businessName).toBe('Existing Studio');

    execFileSync('psql', [
      process.env.DATABASE_URL ?? '',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `INSERT INTO "PortfolioImage" (id, "techId", key, url) VALUES ('33333333-3333-4333-8333-333333333333', '${tech.userId}', 'kept-key', 'https://example.com/kept.jpg')`,
    ]);

    const updated = await request(server)
      .patch('/profiles/me/client')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({
        fullName: 'Mina Nguyen',
        avatarUrl: 'https://example.com/avatar.jpg',
        nailPreferences: { shapes: ['almond'], notes: 'Gel only' },
      })
      .expect(200);
    expect(responseRecord(updated).fullName).toBe('Mina Nguyen');

    const favorited = await request(server)
      .post('/profiles/me/client/favorites')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ designId: '33333333-3333-4333-8333-333333333333' })
      .expect(200);
    const favorites = responseRecord(favorited).favoriteDesigns;
    expect(Array.isArray(favorites)).toBe(true);
    expect(JSON.stringify(favorites)).toContain('https://example.com/kept.jpg');

    await request(server)
      .get('/profiles/me/technician')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(403);
    await request(server)
      .post('/nail-tech-profile/create')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({
        userId: client.userId,
        yearOfExp: 1,
        ratingAvg: 0,
        bufferMinutes: 10,
        workingHours: { monday: ['09:00-17:00'] },
      })
      .expect(403);
  });

  it('publishes a technician profile only after approval and keeps the portfolio', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const tech = await registerAndSignIn(server, sent, 'tech_two', 'NAIL_TECH');
    await request(server)
      .get('/nail-tech-profile')
      .expect(200)
      .expect((response) => {
        const body = responseRecord(response);
        const data = body.data;
        const serialized = JSON.stringify(data);
        expect(serialized).not.toContain(tech.userId);
      });

    const created = await request(server)
      .post('/nail-tech-profile/create')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({
        userId: tech.userId,
        bio: 'Keep this bio',
        yearOfExp: 8,
        ratingAvg: 5,
        bufferMinutes: 10,
        workingHours: { tuesday: ['10:00-18:00'] },
      })
      .expect(201);
    const profileId = textField(created, 'id');
    execFileSync('psql', [
      process.env.DATABASE_URL ?? '',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `INSERT INTO "PortfolioImage" (id, "techId", key, url) VALUES ('44444444-4444-4444-8444-444444444444', '${tech.userId}', 'second-key', 'https://example.com/second.jpg')`,
    ]);

    await request(server).get(`/nail-tech-profile/${profileId}`).expect(404);

    const adminUser = await request(server)
      .post('/auth/admins')
      .set('x-admin-provision-key', 'profile-provision-key')
      .send(account('admin_one', 'admin@example.com'))
      .expect(201);
    const admin = await request(server)
      .post('/auth/signin')
      .send({ username: 'admin_one', password: 'StrongP@ssw0rd' })
      .expect(200);
    await request(server)
      .patch(`/auth/users/${textField(adminUser, 'id')}/technician-status`)
      .set('Authorization', `Bearer ${textField(admin, 'accessToken')}`)
      .send({ status: 'APPROVED' })
      .expect(403);

    await request(server)
      .patch(`/auth/users/${tech.userId}/technician-status`)
      .set('Authorization', `Bearer ${textField(admin, 'accessToken')}`)
      .send({ status: 'APPROVED' })
      .expect(200);

    const mine = await request(server)
      .patch('/profiles/me/technician')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({
        businessName: 'Second Studio',
        description: 'Nail art and gel',
        profilePictureUrl: 'https://example.com/profile.jpg',
        coverImageUrl: 'https://example.com/cover.jpg',
        specialties: ['gel', 'nail art'],
        location: 'Arlington, VA',
        timeZone: 'America/New_York',
        socialLinks: { instagram: 'https://instagram.com/second' },
      })
      .expect(200);
    const view = responseRecord(mine);
    expect(view.businessName).toBe('Second Studio');
    expect(view.bio).toBe('Keep this bio');
    expect(view.serviceManagementPath).toBe('/services');
    expect(JSON.stringify(view.portfolio)).toContain(
      'https://example.com/second.jpg',
    );

    const listed = await request(server).get('/nail-tech-profile').expect(200);
    expect(JSON.stringify(responseRecord(listed).data)).toContain(tech.userId);
    const pub = await request(server)
      .get(`/nail-tech-profile/${profileId}`)
      .expect(200);
    expect(responseRecord(pub).coverImageUrl).toBe(
      'https://example.com/cover.jpg',
    );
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

async function registerAndSignIn(
  server: Parameters<typeof request>[0],
  sent: OutboundMail[],
  username: string,
  role: 'CLIENT' | 'NAIL_TECH',
): Promise<{ accessToken: string; userId: string }> {
  const before = sent.length;
  const created = await request(server)
    .post('/auth/register')
    .send({ ...account(username, `${username}@example.com`), role })
    .expect(201);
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
    userId: textField(created, 'id'),
  };
}

function tokenFrom(text: string): string {
  const match = text.match(/token=([A-Za-z0-9_-]+)/);
  if (!match?.[1]) {
    throw new Error('email did not include a token');
  }
  return match[1];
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
