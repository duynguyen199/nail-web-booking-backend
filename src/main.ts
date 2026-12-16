import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ValidationPipe } from '@nestjs/common';
import { configureHttpSecurity, swaggerEnabled } from './config/http-security';
import { publicErrorText } from './config/redact';
import { readRuntimeConfig } from './config/runtime-config';

import * as dotenv from 'dotenv';
dotenv.config();
async function bootstrap() {
  const runtime = readRuntimeConfig();
  const app = await NestFactory.create(AppModule);
  configureHttpSecurity(app);
  app.enableCors({
    origin: runtime.allowedOrigins,
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  if (swaggerEnabled()) {
    const config = new DocumentBuilder()
      .setTitle('Nail Booking API')
      .setDescription(
        'Nail booking API. Technician ids stored on appointments, availability, prices, and portfolio rows are user ids. Slot queries also accept a profile id and return the user id. Booking snapshots keep the service name, price, duration, currency, and design. Overlapping active appointments return 409.',
      )
      .setVersion('1.0.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        'access-token',
      )
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
      },
      customSiteTitle: 'Nail Booking API Docs',
    });
    console.log('Swagger Docs: http://localhost:3001/api/docs');
  }

  const port = runtime.port;
  await app.listen(port);
  console.log(`Server running on http://localhost:${port}`);
}

bootstrap().catch((error: unknown) => {
  console.error(publicErrorText(error));
  process.exit(1);
});
