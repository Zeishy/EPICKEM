import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { AppModule } from "./app/app.module.js";
import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter.js";
import { LoggingInterceptor } from "./common/interceptors/logging.interceptor.js";
import { PinoLoggerService } from "./common/services/pino-logger.service.js";

const logger = PinoLoggerService.getInstance();

export async function createApp() {
  const app = await NestFactory.create(AppModule);

  // Filtre d'exceptions global
  app.useGlobalFilters(new AllExceptionsFilter(logger));

  // Intercepteur de logging global
  app.useGlobalInterceptors(new LoggingInterceptor(logger));

  // Configuration Swagger/OpenAPI
  const config = new DocumentBuilder()
    .setTitle("EPICKEM API")
    .setDescription("API de gestion des tournois esport")
    .setVersion("1.0.0")
    .addTag("health", "Health checks")
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("docs", app, document);

  return app;
}

export async function bootstrap() {
  const app = await createApp();

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port, "0.0.0.0");

  logger.info(`API démarrée sur http://localhost:${port}`);
  logger.info(`OpenAPI disponible sur http://localhost:${port}/docs`);
  logger.info(`Health check: http://localhost:${port}/health`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  bootstrap().catch((err) => {
    logger.error(err, "Erreur au démarrage");
    process.exit(1);
  });
}
