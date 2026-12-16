import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from './../src/testing/isolated-database';

jest.setTimeout(120000);

describe('Nail booking API (e2e)', () => {
  const databaseName = 'nail_test_e2e_signin';
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let app: INestApplication<App>;

  beforeAll(async () => {
    const databaseUrl = recreateDisposableDatabase(databaseName);
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET ??= 'e2e-startup-secret-value';
    process.env.JWT_ACCESS_TTL_SECONDS ??= '900';
    process.env.JWT_REFRESH_TTL_DAYS ??= '30';
    process.env.REDIS_URL ??= 'redis://127.0.0.1:6379';
    process.env.ALLOWED_ORIGINS ??= 'http://localhost:5173';
    process.env.APP_PUBLIC_URL ??= 'http://localhost:5173';
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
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
      if (originalDatabaseUrl === undefined) {
        process.env.DATABASE_URL =
          'postgresql://postgres:postgres@127.0.0.1:5432/postgres';
      } else {
        process.env.DATABASE_URL = originalDatabaseUrl;
      }
      dropDisposableDatabase(databaseName);
    }
  });

  it('rejects an unknown sign-in', () => {
    return request(app.getHttpServer())
      .post('/auth/signin')
      .send({ username: 'nobody', password: 'StrongP@ssw0rd' })
      .expect(401);
  });
});
