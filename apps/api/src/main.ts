import { NestFactory } from "@nestjs/core";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { Logger, LoggerErrorInterceptor } from "nestjs-pino";
import { AppModule } from "./app.module.js";
import { RealtimeIoAdapter } from "./realtime/index.js";
import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter.js";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
  });

  app.useLogger(app.get(Logger));

  app.useGlobalFilters(new AllExceptionsFilter());

  app.useGlobalInterceptors(new LoggerErrorInterceptor());

  app.useWebSocketAdapter(
    new RealtimeIoAdapter(app, {
      redisUrl: process.env.REDIS_URL,
      origins: (process.env.WEB_ORIGIN ?? "http://localhost:5173").split(",").map((o) => o.trim()),
    }),
  );

  const port = Number(process.env.PORT ?? 3000);
  const baseUrl = process.env.BASE_URL ?? `http://localhost:${port}`;
  const config = new DocumentBuilder()
    .setTitle("EPICKEM API")
    .setDescription("API pour les tournois d'esports avec pronostics")
    .setVersion("0.0.0")
    .addServer(baseUrl, process.env.NODE_ENV === "production" ? "Production" : "Development")
    // Les routes sont protégées par défaut (#18) : /docs doit permettre de coller un jeton.
    .addBearerAuth({ type: "http", scheme: "bearer", bearerFormat: "JWT" })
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
