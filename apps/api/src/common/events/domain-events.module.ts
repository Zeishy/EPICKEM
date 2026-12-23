import { Global, Module } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { DomainEventBusService } from "./domain-event-bus.service.js";
import { MatchResultRecalculationSubscriber } from "./subscribers/match-result-recalculation.subscriber.js";

/**
 * Module des événements de domaine.
 * Configure le bus d'événements (EventEmitter2) et enregistre les abonnés.
 * Conformité ADR-003 : point central pour tous les événements métier.
 *
 * @Global() - Rendu global pour que tous les modules accèdent à DomainEventBusService
 * sans l'importer explicitement. Cohérent avec PrismaModule.
 */
@Global()
@Module({
  imports: [
    EventEmitterModule.forRoot({
      wildcard: false,
      delimiter: ".",
      newListener: false,
      removeListener: false,
      /**
       * maxListeners: 10
       * Nombre d'abonnés max par événement avant warning.
       * ADR-004 identifie ~7 recalculs en cascade (arbre, qualifiés, points, classements, etc.).
       * Fixé à 10 pour laisser de la marge (3 abonnés supplémentaires pour évolution).
       * Les warnings aideront à détecter les boucles ou dépendances manquées.
       */
      maxListeners: 10,
      verboseMemoryLeak: false,
      ignoreErrors: false,
    }),
  ],
  providers: [DomainEventBusService, MatchResultRecalculationSubscriber],
  exports: [DomainEventBusService],
})
export class DomainEventsModule {}
