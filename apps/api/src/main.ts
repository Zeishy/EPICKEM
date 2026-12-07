import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ValidationPipe } from '@nestjs/common';
import pino from 'pino';
import { AppModule } from './app/app.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor.js';

const logger = pino(
  process.env.NODE_ENV === 'production'
    ? undefined
    : { transport: { target: 'pino-pretty' } },
);

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: false });

  // Validation globale
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Filtre d'exceptions global
  app.useGlobalFilters(new AllExceptionsFilter());

  // Intercepteur de logging global
  app.useGlobalInterceptors(new LoggingInterceptor());

  // Configuration Swagger/OpenAPI
  const config = new DocumentBuilder()
    .setTitle('EPICKEM API')
    .setDescription('API de gestion des tournois esport')
    .setVersion('1.0.0')
    .addTag('health', 'Health checks')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document);

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port, '0.0.0.0');

  logger.info(`API démarrée sur http://localhost:${port}`);
  logger.info(`OpenAPI disponible sur http://localhost:${port}/docs`);
  logger.info(`Health check: http://localhost:${port}/health`);
}

bootstrap().catch((err) => {
  logger.error(err, 'Erreur au démarrage');
  process.exit(1);
});
