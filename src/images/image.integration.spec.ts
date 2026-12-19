import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import { MailService, type OutboundMail } from 'src/auth/mail.service';
import { ImageModule } from 'src/images/image.module';
import { NailTechProfileModule } from 'src/nail-tech-profile/nail-tech-profile.module';
import { PortfolioModule } from 'src/portfolio/portfolio.module';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';
import S3rver from 's3rver';

const DATABASE_NAME = 'nail_test_image_api';
const PUBLIC_BUCKET = 'nail-public-test';
const PRIVATE_BUCKET = 'nail-private-test';
const LEGACY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const REFERENCED_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const SERVICE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const APPOINTMENT_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const LEGACY_KEY = 'legacy/kept.jpg';
const REFERENCED_KEY = 'portfolio/referenced-legacy.jpg';
const ORPHAN_KEY = 'portfolio/orphan-upload.jpg';

@Module({
  imports: [ImageModule, PortfolioModule, NailTechProfileModule],
})
class ImageTestModule {}

describe('Image integration', () => {
  const sent: OutboundMail[] = [];
  let app: INestApplication;
  let storage: S3rver;
  let s3: S3Client;
  let endpoint = '';
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let clientUser: Session;
  let techUser: Session;
  let otherUser: Session;

  beforeAll(async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nail-images-'));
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
    endpoint = `http://127.0.0.1:${address.port}`;
    if (!endpoint.startsWith('http://127.0.0.1:')) {
      throw new Error('Refusing to test uploads against a non-local endpoint');
    }
    process.env.S3_ENDPOINT = endpoint;
    process.env.S3_REGION = 'us-east-1';
    // S3rver's built-in dummy account. This is not a cloud credential.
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
    process.env.IMAGE_ORPHAN_GRACE_SECONDS = '0';
    process.env.JWT_SECRET = 'image-integration-secret';
    process.env.JWT_ACCESS_TTL_SECONDS = '900';
    process.env.JWT_REFRESH_TTL_DAYS = '30';
    process.env.ADMIN_PROVISION_KEY = 'image-provision-key';
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';

    const databaseUrl = recreateDisposableDatabase(DATABASE_NAME);
    process.env.DATABASE_URL = databaseUrl;
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });

    s3 = new S3Client({
      region: 'us-east-1',
      endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: 'S3RVER',
        secretAccessKey: 'S3RVER',
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });

    const moduleRef = await Test.createTestingModule({
      imports: [ImageTestModule],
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
    rememberApp(app);
    const server = http();
    clientUser = await registerAndSignIn(server, sent, 'client_img', 'CLIENT');
    techUser = await registerAndSignIn(server, sent, 'tech_img', 'NAIL_TECH');
    otherUser = await registerAndSignIn(server, sent, 'other_img', 'CLIENT');
    await request(server)
      .post('/nail-tech-profile/create')
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .send({
        userId: techUser.userId,
        yearOfExp: 6,
        ratingAvg: 0,
        bufferMinutes: 15,
        workingHours: { monday: ['09:00-17:00'] },
        businessName: 'Image Studio',
      })
      .expect(201);
    execFileSync('psql', [
      databaseUrl,
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `
        INSERT INTO "PortfolioImage" (id, "techId", key, url)
        VALUES
          ('${LEGACY_ID}', '${techUser.userId}', '${LEGACY_KEY}', 'https://example.com/kept.jpg'),
          ('${REFERENCED_ID}', '${techUser.userId}', '${REFERENCED_KEY}', 'https://cdn.example/referenced.jpg');
        INSERT INTO "Service" (
          id, name, description, "durationMinutes", price, "isActive", "createdAt", "updatedAt"
        ) VALUES (
          '${SERVICE_ID}', 'Gel image', 'Gel', 60, 40, true, NOW(), NOW()
        );
        INSERT INTO "Appointment" (
          id, "clientId", "techId", "serviceId", "startAt", "endAt", status, "createdAt"
        ) VALUES (
          '${APPOINTMENT_ID}', '${clientUser.userId}', '${techUser.userId}', '${SERVICE_ID}',
          NOW(), NOW() + INTERVAL '1 hour', 'PENDING', NOW()
        );
      `,
    ]);
    await s3.send(
      new PutObjectCommand({
        Bucket: PUBLIC_BUCKET,
        Key: LEGACY_KEY,
        Body: Buffer.from('legacy-image-bytes'),
        ContentLength: Buffer.byteLength('legacy-image-bytes'),
      }),
    );
    await s3.send(
      new PutObjectCommand({
        Bucket: PUBLIC_BUCKET,
        Key: REFERENCED_KEY,
        Body: Buffer.from('referenced-image-bytes'),
        ContentLength: Buffer.byteLength('referenced-image-bytes'),
      }),
    );
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await storage?.close();
    s3?.destroy();
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
    dropDisposableDatabase(DATABASE_NAME);
  });

  it('rejects a non-image and an oversized upload', async () => {
    const server = http();
    const text = await request(server)
      .post('/images/avatar')
      .set('Authorization', `Bearer ${clientUser.accessToken}`)
      .attach('file', Buffer.from('not an image'), {
        filename: 'notes.txt',
        contentType: 'image/jpeg',
      })
      .expect(400);
    expect(JSON.stringify(responseBody(text))).toContain('JPEG');

    const oversized = await request(server)
      .post('/images/avatar')
      .set('Authorization', `Bearer ${clientUser.accessToken}`)
      .attach('file', Buffer.alloc(25000, 1), {
        filename: 'big.jpg',
        contentType: 'image/jpeg',
      })
      .expect(400);
    expect(JSON.stringify(responseBody(oversized))).toContain('too large');
  });

  it('uploads and replaces a profile image', async () => {
    const server = http();
    const first = await request(server)
      .post('/images/avatar')
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .attach('file', await sampleJpeg(), {
        filename: 'profile.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    const firstKey = textField(first, 'objectKey');
    const firstUrl = textField(first, 'url');
    expect(firstUrl).toContain(endpoint);
    expect(await objectExists(s3, PUBLIC_BUCKET, firstKey)).toBe(true);
    expect(
      await objectExists(s3, PUBLIC_BUCKET, textField(first, 'thumbnailKey')),
    ).toBe(true);

    const me = await request(server)
      .get('/auth/me')
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .expect(200);
    expect(textField(me, 'avatarUrl')).toBe(firstUrl);
    const profile = await request(server)
      .get('/profiles/me/technician')
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .expect(200);
    expect(textField(profile, 'profilePictureUrl')).toBe(firstUrl);

    const content = await request(server)
      .get(`/images/${textField(first, 'id')}/content`)
      .expect(200);
    expect(header(content, 'content-type')).toContain('image/jpeg');
    expect(
      (await objectBytes(s3, PUBLIC_BUCKET, firstKey)).subarray(0, 3),
    ).toEqual(Buffer.from([0xff, 0xd8, 0xff]));

    const second = await request(server)
      .post('/images/avatar')
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .attach('file', await sampleJpeg(12, 12), {
        filename: 'profile-2.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    expect(textField(second, 'url')).not.toBe(firstUrl);
    expect(await objectExists(s3, PUBLIC_BUCKET, firstKey)).toBe(false);
    expect(
      await objectExists(s3, PUBLIC_BUCKET, textField(second, 'objectKey')),
    ).toBe(true);
  });

  it('lets a technician replace a business cover and blocks a client', async () => {
    const server = http();
    await request(server)
      .post('/images/cover')
      .set('Authorization', `Bearer ${clientUser.accessToken}`)
      .attach('file', await sampleJpeg(), {
        filename: 'cover.jpg',
        contentType: 'image/jpeg',
      })
      .expect(403);

    const cover = await request(server)
      .post('/images/cover')
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .attach('file', await sampleJpeg(), {
        filename: 'cover.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    const profile = await request(server)
      .get('/profiles/me/technician')
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .expect(200);
    expect(textField(profile, 'coverImageUrl')).toBe(textField(cover, 'url'));

    const replaced = await request(server)
      .post(`/images/${textField(cover, 'id')}`)
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .attach('file', await sampleJpeg(20, 10), {
        filename: 'cover-2.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    expect(
      await objectExists(s3, PUBLIC_BUCKET, textField(cover, 'objectKey')),
    ).toBe(false);
    expect(
      await objectExists(s3, PUBLIC_BUCKET, textField(replaced, 'objectKey')),
    ).toBe(true);
  });

  it('stores multiple portfolio photos and keeps existing images', async () => {
    const server = http();
    const created = await request(server)
      .post(`/portfolio/${techUser.userId}/portfolio`)
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .attach('file', await sampleJpeg(), {
        filename: 'design.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    const design = responseBody(created);
    const designId = text(design, 'id');
    const originalUrl = text(design, 'url');
    const photos = asArray(design.photos);
    expect(photos).toHaveLength(1);
    const primaryId = text(asRecord(photos[0]), 'id');

    await request(server)
      .post(`/portfolio/${otherUser.userId}/portfolio`)
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .attach('file', await sampleJpeg(), {
        filename: 'nope.jpg',
        contentType: 'image/jpeg',
      })
      .expect(403);

    const extra = await request(server)
      .post(`/images/portfolio/${designId}`)
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .attach('file', await sampleJpeg(18, 18), {
        filename: 'angle.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);

    const listed = responseArray(
      await request(server)
        .get(`/portfolio/${techUser.userId}/portfolio`)
        .expect(200),
    );
    const match = listed.map(asRecord).find((row) => row.id === designId);
    if (!match) throw new Error('Expected the new design');
    expect(match.url).toBe(originalUrl);
    expect(asArray(match.photos)).toHaveLength(2);
    expect(JSON.stringify(listed)).toContain('https://example.com/kept.jpg');
    expect(JSON.stringify(listed)).toContain(
      'https://cdn.example/referenced.jpg',
    );

    const replaced = await request(server)
      .post(`/images/${primaryId}`)
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .attach('file', await sampleJpeg(22, 14), {
        filename: 'primary.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    const after = responseArray(
      await request(server)
        .get(`/portfolio/${techUser.userId}/portfolio`)
        .expect(200),
    );
    const updated = after.map(asRecord).find((row) => row.id === designId);
    if (!updated) throw new Error('Expected the design to remain');
    expect(updated.url).toBe(textField(replaced, 'url'));
    expect(updated.url).not.toBe(originalUrl);

    await request(server)
      .delete(`/images/${textField(extra, 'id')}`)
      .set('Authorization', `Bearer ${otherUser.accessToken}`)
      .expect(403);
    await request(server)
      .delete(`/images/${textField(extra, 'id')}`)
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .expect(200);
    expect(
      await objectExists(s3, PUBLIC_BUCKET, textField(extra, 'objectKey')),
    ).toBe(false);
  });

  it('keeps client inspiration images private', async () => {
    const server = http();
    await request(server)
      .post('/images/inspiration')
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .attach('file', await sampleJpeg(), {
        filename: 'idea.jpg',
        contentType: 'image/jpeg',
      })
      .expect(403);

    const saved = await request(server)
      .post('/images/inspiration')
      .set('Authorization', `Bearer ${clientUser.accessToken}`)
      .attach('file', await sampleJpeg(), {
        filename: 'idea.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    expect(responseBody(saved).url).toBeNull();
    expect(textField(saved, 'bucket')).toBe(PRIVATE_BUCKET);
    const key = textField(saved, 'objectKey');
    expect(await objectExists(s3, PRIVATE_BUCKET, key)).toBe(true);
    expect(await objectExists(s3, PUBLIC_BUCKET, key)).toBe(false);

    await request(server)
      .get(`/images/${textField(saved, 'id')}/content`)
      .expect(401);
    await request(server)
      .get(`/images/${textField(saved, 'id')}/content`)
      .set('Authorization', `Bearer ${otherUser.accessToken}`)
      .expect(403);
    const owned = await request(server)
      .get(`/images/${textField(saved, 'id')}/thumbnail`)
      .set('Authorization', `Bearer ${clientUser.accessToken}`)
      .expect(200);
    expect(header(owned, 'content-type')).toContain('image/jpeg');
    expect(
      (
        await objectBytes(s3, PRIVATE_BUCKET, textField(saved, 'thumbnailKey'))
      ).subarray(0, 3),
    ).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  });

  it('limits appointment reference images to the client and technician', async () => {
    const server = http();
    await request(server)
      .post(`/images/appointments/${APPOINTMENT_ID}`)
      .set('Authorization', `Bearer ${otherUser.accessToken}`)
      .attach('file', await sampleJpeg(), {
        filename: 'ref.jpg',
        contentType: 'image/jpeg',
      })
      .expect(403);

    const saved = await request(server)
      .post(`/images/appointments/${APPOINTMENT_ID}`)
      .set('Authorization', `Bearer ${clientUser.accessToken}`)
      .attach('file', await sampleJpeg(), {
        filename: 'ref.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    expect(responseBody(saved).url).toBeNull();
    expect(textField(saved, 'bucket')).toBe(PRIVATE_BUCKET);
    const id = textField(saved, 'id');
    const key = textField(saved, 'objectKey');
    expect(await objectExists(s3, PUBLIC_BUCKET, key)).toBe(false);

    await request(server)
      .get(`/images/${id}/content`)
      .set('Authorization', `Bearer ${otherUser.accessToken}`)
      .expect(403);
    const viewed = await request(server)
      .get(`/images/${id}/content`)
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .expect(200);
    expect(header(viewed, 'content-type')).toContain('image/jpeg');
    expect((await objectBytes(s3, PRIVATE_BUCKET, key)).subarray(0, 3)).toEqual(
      Buffer.from([0xff, 0xd8, 0xff]),
    );
    await request(server)
      .delete(`/images/${id}`)
      .set('Authorization', `Bearer ${techUser.accessToken}`)
      .expect(403);
    await request(server)
      .delete(`/images/${id}`)
      .set('Authorization', `Bearer ${clientUser.accessToken}`)
      .expect(200);
    expect(await objectExists(s3, PRIVATE_BUCKET, key)).toBe(false);
  });

  it('rejects a new reference photo after the appointment is cancelled', async () => {
    execFileSync(
      'psql',
      [
        process.env.DATABASE_URL ?? '',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        `UPDATE "Appointment" SET status = 'CANCELLED' WHERE id = '${APPOINTMENT_ID}'`,
      ],
      { stdio: 'inherit' },
    );
    await request(http())
      .post(`/images/appointments/${APPOINTMENT_ID}`)
      .set('Authorization', `Bearer ${clientUser.accessToken}`)
      .attach('file', await sampleJpeg(), {
        filename: 'late.jpg',
        contentType: 'image/jpeg',
      })
      .expect(400);
  });

  it('sweeps orphaned uploads and leaves existing images in place', async () => {
    const server = http();
    const orphan = Buffer.from('orphan-bytes');
    await s3.send(
      new PutObjectCommand({
        Bucket: PUBLIC_BUCKET,
        Key: ORPHAN_KEY,
        Body: orphan,
        ContentLength: orphan.length,
      }),
    );
    const cleaned = await request(server)
      .post('/images/maintenance/cleanup')
      .set('Authorization', `Bearer ${clientUser.accessToken}`)
      .expect(200);
    expect(responseBody(cleaned).deleted).toEqual(expect.any(Number));
    expect(await objectExists(s3, PUBLIC_BUCKET, ORPHAN_KEY)).toBe(false);
    expect(await objectBytes(s3, PUBLIC_BUCKET, LEGACY_KEY)).toEqual(
      Buffer.from('legacy-image-bytes'),
    );
    expect(await objectBytes(s3, PUBLIC_BUCKET, REFERENCED_KEY)).toEqual(
      Buffer.from('referenced-image-bytes'),
    );

    const row = execFileSync(
      'psql',
      [
        process.env.DATABASE_URL ?? '',
        '-t',
        '-A',
        '-c',
        `SELECT key || '|' || url FROM "PortfolioImage" WHERE id IN ('${LEGACY_ID}', '${REFERENCED_ID}') ORDER BY id`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(row).toBe(
      [
        `${LEGACY_KEY}|https://example.com/kept.jpg`,
        `${REFERENCED_KEY}|https://cdn.example/referenced.jpg`,
      ].join('\n'),
    );
  });
});

interface Session {
  accessToken: string;
  userId: string;
}

function http(): Parameters<typeof request>[0] {
  return appHttp();
}

let appRef: INestApplication | undefined;

function appHttp(): Parameters<typeof request>[0] {
  if (!appRef) throw new Error('App is not started');
  return appRef.getHttpServer() as Parameters<typeof request>[0];
}

function rememberApp(app: INestApplication): void {
  appRef = app;
}

async function sampleJpeg(width = 32, height = 24): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 180, g: 40, b: 90 },
    },
  })
    .jpeg()
    .toBuffer();
}

async function objectExists(
  client: S3Client,
  bucket: string,
  key: string,
): Promise<boolean> {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

async function objectBytes(
  client: S3Client,
  bucket: string,
  key: string,
): Promise<Buffer> {
  const output = await client.send(
    new GetObjectCommand({ Bucket: bucket, Key: key }),
  );
  if (!isByteSource(output.Body)) throw new Error('Expected an object body');
  return Buffer.from(await output.Body.transformToByteArray());
}

function isByteSource(
  value: unknown,
): value is { transformToByteArray(): Promise<Uint8Array> } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'transformToByteArray' in value &&
    typeof value.transformToByteArray === 'function'
  );
}

function isMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  if (
    'name' in error &&
    (error.name === 'NotFound' || error.name === 'NoSuchKey')
  ) {
    return true;
  }
  if (!('$metadata' in error)) return false;
  const metadata: unknown = error.$metadata;
  return (
    typeof metadata === 'object' &&
    metadata !== null &&
    'httpStatusCode' in metadata &&
    metadata.httpStatusCode === 404
  );
}

function header(response: unknown, name: string): string {
  if (
    typeof response !== 'object' ||
    response === null ||
    !('headers' in response)
  ) {
    throw new Error('Expected an HTTP response');
  }
  const headers = response.headers;
  if (
    typeof headers !== 'object' ||
    headers === null ||
    Array.isArray(headers)
  ) {
    throw new Error('Expected response headers');
  }
  const value = asRecord(headers)[name];
  if (typeof value !== 'string') {
    throw new Error(`Expected header ${name}`);
  }
  return value;
}

function responseBody(response: unknown): Record<string, unknown> {
  if (
    typeof response !== 'object' ||
    response === null ||
    !('body' in response)
  ) {
    throw new Error('Expected an HTTP response');
  }
  return asRecord(response.body);
}

function responseArray(response: unknown): unknown[] {
  if (
    typeof response !== 'object' ||
    response === null ||
    !('body' in response)
  ) {
    throw new Error('Expected an HTTP response');
  }
  return asArray(response.body);
}

function textField(response: unknown, key: string): string {
  return text(responseBody(response), key);
}

function text(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string')
    throw new Error(`Expected ${key} to be a string`);
  return value;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected an object');
  }
  const record: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    record[key] = entry;
  }
  return record;
}

function asArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Expected an array');
  return value;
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

function tokenFrom(textValue: string): string {
  const match = textValue.match(/token=([A-Za-z0-9_-]+)/);
  if (!match?.[1]) throw new Error('email did not include a token');
  return match[1];
}
