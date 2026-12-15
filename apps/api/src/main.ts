import { NestFactory } from "@nestjs/core";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { ValidationPipe } from "@nestjs/common";
import { Logger, LoggerErrorInterceptor } from "nestjs-pino";
import { AppModule } from "./app.module.js";
import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter.js";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
  });

  // Remplacer le logger NestJS par Pino
  app.useLogger(app.get(Logger));

  // Global error handling
  app.useGlobalFilters(new AllExceptionsFilter());

  // Log errors globally with Pino
  app.useGlobalInterceptors(new LoggerErrorInterceptor());

  // Global validation pipe for class-validator
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Swagger / OpenAPI configuration
  const port = Number(process.env.PORT ?? 3000);
  const baseUrl = process.env.BASE_URL ?? `http://localhost:${port}`;
  const config = new DocumentBuilder()
    .setTitle("EPICKEM API")
    .setDescription("API pour les tournois d'esports avec pronostics")
    .setVersion("0.0.0")
    .addServer(baseUrl, process.env.NODE_ENV === "production" ? "Production" : "Development")
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("docs", app, document);

  await app.listen(port, "0.0.0.0");
  const logger = app.get(Logger);
  logger.log(`API listening on http://localhost:${port}`);
  logger.log(`Swagger docs available at http://localhost:${port}/docs`);
  logger.log(`OpenAPI spec available at http://localhost:${port}/docs-json`);
}

bootstrap().catch((err) => {
  console.error("Failed to bootstrap application", err);
  process.exit(1);
});
