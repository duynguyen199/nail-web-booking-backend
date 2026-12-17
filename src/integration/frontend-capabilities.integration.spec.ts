import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { createServer, type Server } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import { AppModule } from 'src/app.module';
import { totpCode } from 'src/auth/totp';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';
import S3rver from 's3rver';

const DATABASE_NAME = 'nail_test_frontend_api';
const PUBLIC_BUCKET = 'nail-frontend-public';
const PRIVATE_BUCKET = 'nail-frontend-private';
const PASSWORD = 'StrongP@ssw0rd';

jest.setTimeout(120000);

describe('frontend capabilities', () => {
  const messages: string[] = [];
  let app: INestApplication;
  let storage: S3rver;
  let smtp: Server;
  let databaseUrl = '';

  beforeAll(async () => {
    const smtpPort = await listenSmtp(messages, (server) => {
      smtp = server;
    });
    const directory = mkdtempSync(join(tmpdir(), 'nail-frontend-api-'));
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
    process.env.JWT_SECRET = 'frontend-api-integration-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.ADMIN_PROVISION_KEY = 'frontend-api-provision-key';
    process.env.ADMIN_MFA_REQUIRED = 'false';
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
    process.env.TWILIO_AUTH_TOKEN = 'frontend-api-twilio-token';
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

  it('covers designs, inspiration, offerings, preferences, discovery, and MFA recovery', async () => {
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const prisma = app.get(PrismaService);
    const jpeg = await sampleJpeg();

    await request(server)
      .post('/auth/register')
      .send(account('client_api', 'client.api@example.com', 'CLIENT'))
      .expect(201);
    await request(server)
      .post('/auth/register')
      .send(account('client_other', 'client.other@example.com', 'CLIENT'))
      .expect(201);
    await request(server)
      .post('/auth/register')
      .send(account('tech_api', 'tech.api@example.com', 'NAIL_TECH'))
      .expect(201);
    await request(server)
      .post('/auth/register')
      .send(account('tech_other', 'tech.other@example.com', 'NAIL_TECH'))
      .expect(201);
    await waitFor(() => messages.length >= 4);

    for (const message of messages.slice(0, 4)) {
      await request(server)
        .post('/auth/verify-email')
        .send({ token: tokenFrom(message) })
        .expect(200);
    }

    const client = await signIn(server, 'client_api');
    const otherClient = await signIn(server, 'client_other');
    const tech = await signIn(server, 'tech_api');
    const otherTech = await signIn(server, 'tech_other');
    const admin = await provisionAdmin(server);

    await request(server)
      .post(`/admin/technicians/${tech.userId}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ note: 'Ready' })
      .expect(200);
    await request(server)
      .post(`/admin/technicians/${otherTech.userId}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ note: 'Ready' })
      .expect(200);

    const category = await request(server)
      .post('/admin/service-categories')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ name: 'Gel', description: 'Gel color' })
      .expect(201);
    const catalog = await request(server)
      .post('/services/create')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        name: 'Gel manicure',
        description: 'Catalog gel manicure',
        durationMinutes: 60,
        price: 50,
        isActive: true,
      })
      .expect(201);
    const serviceId = textField(catalog.body, 'id');
    await request(server)
      .patch(`/admin/services/${serviceId}/category`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ categoryId: textField(category.body, 'id') })
      .expect(200);

    const offering = await request(server)
      .post('/services/technician')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({ serviceId, price: 80, durationMinutes: 60 })
      .expect(201);
    const offeringId = textField(offering.body, 'id');
    await request(server)
      .patch(`/services/technician/${offeringId}`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ price: 10 })
      .expect(403);
    await request(server)
      .patch(`/services/${serviceId}`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({ price: 10 })
      .expect(403);

    const firstUpload = await request(server)
      .post(`/portfolio/${tech.userId}/portfolio`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .attach('file', jpeg, { filename: 'one.jpg', contentType: 'image/jpeg' })
      .expect(201);
    const secondUpload = await request(server)
      .post(`/portfolio/${tech.userId}/portfolio`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .attach('file', jpeg, { filename: 'two.jpg', contentType: 'image/jpeg' })
      .expect(201);
    const almondId = textField(firstUpload.body, 'id');
    const squareId = textField(secondUpload.body, 'id');
    const firstPhotoId = textField(
      asArray(firstUpload.body, 'photos')[0],
      'id',
    );

    const extra = await request(server)
      .post(`/images/portfolio/${almondId}`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .attach('file', jpeg, {
        filename: 'extra.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    const extraPhotoId = textField(extra.body, 'id');

    await request(server)
      .patch(`/designs/${almondId}`)
      .set('Authorization', `Bearer ${otherTech.accessToken}`)
      .send({ name: 'Stolen' })
      .expect(403);

    const drafted = await request(server)
      .patch(`/designs/${almondId}`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({
        name: 'Soft almond',
        description: 'Nude gel with a chrome tip',
        shape: 'Almond',
        length: 'Medium',
        colors: ['Nude', 'Chrome'],
        technique: 'Gel',
        finish: 'Gloss',
        style: 'Minimal',
        occasion: 'Wedding',
        publication: 'DRAFT',
        audience: 'PRIVATE',
      })
      .expect(200);
    expect(textField(drafted.body, 'name')).toBe('Soft almond');
    expect(textField(drafted.body, 'shape')).toBe('almond');
    expect(textField(drafted.body, 'publication')).toBe('DRAFT');
    expect(asArray(drafted.body, 'colors')).toEqual(['nude', 'chrome']);

    const hidden = await request(server)
      .get(`/portfolio/${tech.userId}/portfolio`)
      .expect(200);
    expect(JSON.stringify(hidden.body)).not.toContain(almondId);

    const mine = await request(server)
      .get('/designs/mine')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(200);
    expect(JSON.stringify(mine.body)).toContain(almondId);

    await request(server)
      .patch(`/portfolio/designs/${almondId}/service`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({ technicianServiceId: offeringId })
      .expect(200);
    await request(server)
      .patch(`/designs/${squareId}`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({
        name: 'Square black',
        shape: 'square',
        length: 'short',
        colors: ['black'],
        publication: 'PUBLISHED',
        audience: 'PUBLIC',
      })
      .expect(200);
    const cheap = await request(server)
      .post('/services/technician')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({ serviceId, price: 40, durationMinutes: 45 });
    // The catalog service can only be priced once per technician.
    expect(cheap.status).toBe(409);

    const secondOfferingCatalog = await request(server)
      .post('/services/create')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        name: 'Polish change',
        description: 'Quick polish change',
        durationMinutes: 30,
        price: 25,
        isActive: true,
      })
      .expect(201);
    const cheapOffering = await request(server)
      .post('/services/technician')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({
        serviceId: textField(secondOfferingCatalog.body, 'id'),
        price: 40,
        durationMinutes: 45,
      })
      .expect(201);
    await request(server)
      .patch(`/portfolio/designs/${squareId}/service`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({ technicianServiceId: textField(cheapOffering.body, 'id') })
      .expect(200);

    await request(server)
      .post(`/designs/${almondId}/publish`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(201);
    await request(server)
      .patch(`/designs/${almondId}`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({ audience: 'PUBLIC' })
      .expect(200);

    const ordered = await request(server)
      .patch(`/designs/${almondId}/photos`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({
        photoIds: [extraPhotoId, firstPhotoId],
        coverPhotoId: extraPhotoId,
      })
      .expect(200);
    const orderedPhotos = asArray(ordered.body, 'photos');
    expect(textField(orderedPhotos[0], 'id')).toBe(extraPhotoId);
    expect(textField(ordered.body, 'url')).toBe(
      textField(orderedPhotos[0], 'url'),
    );

    const discovered = await request(server)
      .get('/designs')
      .query({
        color: 'Nude',
        shape: 'almond',
        length: 'medium',
        category: 'Gel',
        sort: 'newest',
        page: 1,
        limit: 12,
      })
      .expect(200);
    const discoveredRows = asArray(discovered.body, 'data');
    expect(discoveredRows).toHaveLength(1);
    expect(textField(discoveredRows[0], 'id')).toBe(almondId);
    expect(textField(discovered.body, 'total')).toBe('1');

    const sorted = await request(server)
      .get('/designs')
      .query({ sort: 'price_asc', page: 1, limit: 1 })
      .expect(200);
    expect(textField(asArray(sorted.body, 'data')[0], 'id')).toBe(squareId);
    expect(textField(sorted.body, 'total')).toBe('2');
    const secondPage = await request(server)
      .get('/designs')
      .query({ sort: 'price_asc', page: 2, limit: 1 })
      .expect(200);
    expect(textField(asArray(secondPage.body, 'data')[0], 'id')).toBe(almondId);

    const appointment = await prisma.appointment.create({
      data: {
        clientId: client.userId,
        techId: tech.userId,
        serviceId,
        technicianServiceId: offeringId,
        portfolioImageId: almondId,
        serviceName: 'Gel manicure',
        price: 80,
        durationMinutes: 60,
        startAt: new Date('2026-06-01T15:00:00.000Z'),
        endAt: new Date('2026-06-01T16:00:00.000Z'),
      },
    });
    await request(server)
      .patch(`/services/technician/${offeringId}`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .send({ price: 120, durationMinutes: 90, isActive: false })
      .expect(200);
    const afterPriceChange = await prisma.appointment.findUniqueOrThrow({
      where: { id: appointment.id },
    });
    expect(afterPriceChange.price).toBe(80);
    expect(afterPriceChange.durationMinutes).toBe(60);
    expect(afterPriceChange.serviceName).toBe('Gel manicure');

    await request(server)
      .delete(`/services/technician/${offeringId}`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(204);
    const afterRemoval = await prisma.appointment.findUniqueOrThrow({
      where: { id: appointment.id },
    });
    expect(afterRemoval.price).toBe(80);
    expect(afterRemoval.technicianServiceId).toBeNull();
    expect(afterRemoval.portfolioImageId).toBe(almondId);

    await request(server)
      .post(`/designs/${almondId}/archive`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(201);
    const archived = await request(server)
      .get('/designs')
      .query({ color: 'nude' })
      .expect(200);
    expect(asArray(archived.body, 'data')).toHaveLength(0);
    await request(server)
      .delete(`/designs/${almondId}`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(200);
    const afterDelete = await prisma.appointment.findUniqueOrThrow({
      where: { id: appointment.id },
    });
    expect(afterDelete.portfolioImageId).toBe(almondId);
    const mineAfterDelete = await request(server)
      .get('/designs/mine')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(200);
    expect(JSON.stringify(mineAfterDelete.body)).not.toContain(almondId);

    const older = await request(server)
      .post('/images/inspiration')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .attach('file', jpeg, {
        filename: 'idea-a.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    const newer = await request(server)
      .post('/images/inspiration')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .attach('file', jpeg, {
        filename: 'idea-b.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    const olderId = textField(older.body, 'id');
    const newerId = textField(newer.body, 'id');
    await prisma.storedImage.update({
      where: { id: olderId },
      data: { createdAt: new Date('2026-01-01T00:00:00.000Z') },
    });
    expect(textField(older.body, 'visibility')).toBe('PRIVATE');

    const firstPage = await request(server)
      .get('/images/inspiration')
      .query({ page: 1, limit: 1 })
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);
    expect(textField(asArray(firstPage.body, 'data')[0], 'id')).toBe(newerId);
    const inspirationPageTwo = await request(server)
      .get('/images/inspiration')
      .query({ page: 2, limit: 1 })
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);
    expect(textField(asArray(inspirationPageTwo.body, 'data')[0], 'id')).toBe(
      olderId,
    );
    await request(server)
      .get('/images/inspiration')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(403);

    const again = await signIn(server, 'client_api');
    const persisted = await request(server)
      .get('/images/inspiration')
      .set('Authorization', `Bearer ${again.accessToken}`)
      .expect(200);
    expect(JSON.stringify(persisted.body)).toContain(newerId);

    await request(server)
      .post(`/images/${newerId}/shares`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ technicianId: otherClient.userId })
      .expect(400);
    await request(server)
      .post(`/images/${newerId}/shares`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ technicianId: tech.userId })
      .expect(201);
    await request(server)
      .get(`/images/${newerId}/content`)
      .set('Authorization', `Bearer ${otherClient.accessToken}`)
      .expect(403);
    await request(server)
      .get(`/images/${newerId}/content`)
      .set('Authorization', `Bearer ${otherTech.accessToken}`)
      .expect(403);
    await request(server)
      .get(`/images/${newerId}/content`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(200);
    const shared = await request(server)
      .get('/images/inspiration/shared')
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(200);
    expect(JSON.stringify(shared.body)).toContain(newerId);
    expect(textField(asArray(shared.body, 'data')[0], 'visibility')).toBe(
      'PRIVATE',
    );

    await request(server)
      .delete(`/images/${newerId}/shares/${tech.userId}`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(204);
    await request(server)
      .get(`/images/${newerId}/content`)
      .set('Authorization', `Bearer ${tech.accessToken}`)
      .expect(403);
    await request(server)
      .get(`/images/${newerId}/content`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);

    const saved = await request(server)
      .patch('/profiles/me/client')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({
        fullName: 'Mina Nguyen',
        nailPreferences: { shapes: ['almond'], notes: 'Gel only' },
      })
      .expect(200);
    expect(textField(saved.body, 'fullName')).toBe('Mina Nguyen');
    const enriched = await request(server)
      .patch('/profiles/me/client')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({
        nailPreferences: {
          location: 'Arlington',
          budget: '50-100',
          occasion: 'wedding',
          style: 'minimal',
          finish: 'gloss',
        },
      })
      .expect(200);
    const prefs = record(enriched.body, 'nailPreferences');
    expect(prefs.shapes).toEqual(['almond']);
    expect(prefs.notes).toBe('Gel only');
    expect(prefs.location).toBe('Arlington');
    expect(prefs.budget).toBe('50-100');
    expect(textField(enriched.body, 'fullName')).toBe('Mina Nguyen');

    const setup = await request(server)
      .post('/auth/mfa/setup')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);
    const enrolled = await request(server)
      .post('/auth/mfa/enable')
      .send({
        mfaToken: textField(setup.body, 'mfaToken'),
        code: totpCode(textField(setup.body, 'secret')),
      })
      .expect(200);
    const recoveryCodes = stringList(enrolled.body, 'recoveryCodes');
    expect(recoveryCodes).toHaveLength(8);

    const changedEmail = await request(server)
      .patch('/profiles/me/client')
      .set('Authorization', `Bearer ${enrolledAccess(enrolled)}`)
      .send({ email: 'Mina.API@example.com' })
      .expect(200);
    expect(textField(changedEmail.body, 'email')).toBe('mina.api@example.com');
    expect(record(changedEmail.body).emailVerified).toBe(false);
    expect(record(changedEmail.body, 'nailPreferences').shapes).toEqual([
      'almond',
    ]);
    await request(server)
      .post('/auth/signin')
      .send({ username: 'client_api', password: PASSWORD })
      .expect(403);

    const beforeResend = messages.length;
    await request(server)
      .post('/auth/resend-verification')
      .send({ email: 'mina.api@example.com' })
      .expect(204);
    await waitFor(() => messages.length > beforeResend);
    await request(server)
      .post('/auth/verify-email')
      .send({ token: tokenFrom(messages[messages.length - 1]) })
      .expect(200);

    const challenged = await request(server)
      .post('/auth/signin')
      .send({ username: 'client_api', password: PASSWORD })
      .expect(200);
    expect(record(challenged.body).mfaRequired).toBe(true);
    const recovered = await request(server)
      .post('/auth/mfa/verify')
      .send({
        mfaToken: textField(challenged.body, 'mfaToken'),
        code: recoveryCodes[0],
      })
      .expect(200);
    expect(record(recovered.body, 'user').mfaEnabled).toBe(true);
    const challengedAgain = await request(server)
      .post('/auth/signin')
      .send({ username: 'client_api', password: PASSWORD })
      .expect(200);
    await request(server)
      .post('/auth/mfa/verify')
      .send({
        mfaToken: textField(challengedAgain.body, 'mfaToken'),
        code: recoveryCodes[0],
      })
      .expect(401);

    const rotated = await request(server)
      .post('/auth/mfa/recovery-codes')
      .set(
        'Authorization',
        `Bearer ${textField(recovered.body, 'accessToken')}`,
      )
      .send({
        password: PASSWORD,
        code: totpCode(textField(setup.body, 'secret')),
      })
      .expect(200);
    const nextCodes = stringList(rotated.body, 'recoveryCodes');
    expect(nextCodes).toHaveLength(8);
    expect(nextCodes).not.toContain(recoveryCodes[0]);

    const beforeReset = messages.length;
    await request(server)
      .post('/auth/forgot-password')
      .send({ email: 'mina.api@example.com' })
      .expect(204);
    await waitFor(() => messages.length > beforeReset);
    await request(server)
      .post('/auth/reset-password')
      .send({
        token: tokenFrom(messages[messages.length - 1]),
        password: 'NewStrongP@ssw0rd',
      })
      .expect(204);
    const afterReset = await request(server)
      .post('/auth/signin')
      .send({ username: 'client_api', password: 'NewStrongP@ssw0rd' })
      .expect(200);
    expect(record(afterReset.body).mfaRequired).toBe(true);
    await request(server)
      .post('/auth/mfa/verify')
      .send({
        mfaToken: textField(afterReset.body, 'mfaToken'),
        code: nextCodes[0],
      })
      .expect(200);
  });
});

function enrolledAccess(response: { body: unknown }): string {
  return textField(response.body, 'accessToken');
}

async function signIn(
  server: Parameters<typeof request>[0],
  username: string,
): Promise<{ accessToken: string; userId: string }> {
  const response = await request(server)
    .post('/auth/signin')
    .send({ username, password: PASSWORD })
    .expect(200);
  return {
    accessToken: textField(response.body, 'accessToken'),
    userId: textField(record(response.body, 'user'), 'id'),
  };
}

async function provisionAdmin(
  server: Parameters<typeof request>[0],
): Promise<{ accessToken: string; userId: string }> {
  await request(server)
    .post('/auth/admins')
    .set('x-admin-provision-key', 'frontend-api-provision-key')
    .send({
      username: 'admin_api',
      password: PASSWORD,
      email: 'admin.api@example.com',
      phoneNumber: '+12025550199',
    })
    .expect(201);
  return signIn(server, 'admin_api');
}

function account(
  username: string,
  email: string,
  role: 'CLIENT' | 'NAIL_TECH',
) {
  const phones: Record<string, string> = {
    client_api: '+12025550131',
    client_other: '+12025550133',
    tech_api: '+12025550132',
    tech_other: '+12025550134',
  };
  return {
    username,
    password: PASSWORD,
    email,
    phoneNumber: phones[username],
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

function stringList(value: unknown, key: string): string[] {
  const field = (value as Record<string, unknown>)[key];
  if (!Array.isArray(field) || field.some((item) => typeof item !== 'string')) {
    throw new Error(`Missing ${key}`);
  }
  return field as string[];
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
