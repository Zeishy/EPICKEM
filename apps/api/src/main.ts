import { NestFactory } from "@nestjs/core";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { Logger } from "@nestjs/common";
import { AppModule } from "./app.module.js";
import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter.js";
import { LoggingInterceptor } from "./common/interceptors/logging.interceptor.js";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const logger = new Logger("NestFactory");

  // Global error handling
  app.useGlobalFilters(new AllExceptionsFilter());

  // Global logging interceptor (create logger directly instead of trying to get from DI)
  app.useGlobalInterceptors(new LoggingInterceptor(logger));

  // Swagger / OpenAPI configuration
  const config = new DocumentBuilder()
    .setTitle("EPICKEM API")
    .setDescription("API pour les tournois d'esports avec pronostics")
    .setVersion("0.0.0")
    .addServer("http://localhost:3000", "Local development")
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("docs", app, document);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, "0.0.0.0");
  logger.log(`API listening on http://localhost:${port}`);
  logger.log(`Swagger docs available at http://localhost:${port}/docs`);
  logger.log(`OpenAPI spec available at http://localhost:${port}/docs-json`);
}

bootstrap().catch((err) => {
  console.error("Failed to bootstrap application", err);
  process.exit(1);
});
