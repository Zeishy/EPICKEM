import { Module } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { DomainEventBusService } from "./domain-event-bus.service.js";
import { MatchResultRecalculationSubscriber } from "./subscribers/match-result-recalculation.subscriber.js";

/**
 * Module des événements de domaine.
 * Configure le bus d'événements (EventEmitter2) et enregistre les abonnés.
 * Conformité ADR-003 : point central pour tous les événements métier.
 */
@Module({
  imports: [
    EventEmitterModule.forRoot({
      wildcard: false,
      delimiter: ".",
      newListener: false,
      removeListener: false,
      maxListeners: 10,
      verboseMemoryLeak: false,
      ignoreErrors: false,
    }),
  ],
  providers: [DomainEventBusService, MatchResultRecalculationSubscriber],
  exports: [DomainEventBusService],
})
export class DomainEventsModule {}
