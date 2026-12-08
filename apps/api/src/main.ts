import { NestFactory } from "@nestjs/core";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { LoggerErrorInterceptor } from "nestjs-pino";
import { AppModule } from "./app.module.js";
import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter.js";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Global error handling
  app.useGlobalFilters(new AllExceptionsFilter());

  // Log errors globally with Pino
  app.useGlobalInterceptors(new LoggerErrorInterceptor());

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
  console.log(`API listening on http://localhost:${port}`);
  console.log(`Swagger docs available at http://localhost:${port}/docs`);
  console.log(`OpenAPI spec available at http://localhost:${port}/docs-json`);
}

bootstrap().catch((err) => {
  console.error("Failed to bootstrap application", err);
  process.exit(1);
});
