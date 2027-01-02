import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { LoggerModule } from "nestjs-pino";
import { PrismaModule } from "./common/prisma/index.js";
import { HealthModule } from "./health/health.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { JwtAuthGuard, RolesGuard } from "./auth/guards/index.js";
import { DomainEventsModule } from "./common/events/index.js";
import { TournoiModule } from "./tournoi/index.js";
import { EtapeModule } from "./etape/index.js";
import { InscriptionModule } from "./inscription/index.js";
import { ResultatModule } from "./resultat/index.js";
import { JeuModule } from "./jeu/index.js";
import { PronosticModule } from "./pronostic/index.js";

@Module({
  imports: [
    PrismaModule,
    DomainEventsModule,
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
    EtapeModule,
    InscriptionModule,
    ResultatModule,
    JeuModule,
    PronosticModule,
  ],
  providers: [
    // Toute route est protégée par défaut : une route sans `@Public()` exige un jeton valide,
    // et une route sans `@Roles(...)` accepte tout utilisateur connecté.
    // L'ordre compte : on authentifie avant de vérifier le rôle.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
