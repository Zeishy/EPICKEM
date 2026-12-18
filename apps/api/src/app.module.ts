import { Module } from "@nestjs/common";
import { LoggerModule } from "nestjs-pino";
import { PrismaModule } from "./common/prisma/index.js";
import { HealthModule } from "./health/health.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { TournoiModule } from "./tournoi/index.js";

@Module({
  imports: [
    PrismaModule,
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === "production" ? "info" : "debug",
        transport:
          process.env.NODE_ENV === "production"
            ? undefined
            : {
                target: "pino-pretty",
                options: {
                  singleLine: false,
                  colorize: true,
                  ignore: "pid,hostname",
                },
              },
      },
    }),
    HealthModule,
    AuthModule,
    TournoiModule,
  ],
})
export class AppModule {}
