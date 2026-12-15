import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

describe('Nail booking API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    process.env.JWT_SECRET ??= 'e2e-startup-secret-value';
    process.env.JWT_ACCESS_TTL_SECONDS ??= '900';
    process.env.JWT_REFRESH_TTL_DAYS ??= '30';
    process.env.REDIS_URL ??= 'redis://127.0.0.1:6379';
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
    await app.close();
  });

  it('rejects an unknown sign-in', () => {
    return request(app.getHttpServer())
      .post('/auth/signin')
      .send({ username: 'nobody', password: 'StrongP@ssw0rd' })
      .expect(401);
  });
});
