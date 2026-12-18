import { Injectable, Logger } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { randomUUID } from "crypto";
import { DOMAIN_EVENTS } from "./domain-events.js";
import type { MatchResultRecorded } from "./domain-events.js";

/**
 * Service de bus d'événements de domaine.
 * Centralise l'émission des événements métier et les adresse aux abonnés (subscribers).
 *
 * Conformité ADR-003 :
 * - Les quatre sources de résultats (saisie, déclaration, import, start.gg) passeront
 *   par cette interface pour émettre `MatchResultRecorded`.
 * - Les abonnés (recalcul de l'arbre, des qualifiés, des points) seront découplés de
 *   la source et recevront le même événement.
 * - L'échec d'un abonné ne fait pas échouer l'émission (livraison garantie côté événement,
 *   mais les abonnés doivent gérer leurs erreurs).
 */
@Injectable()
export class DomainEventBusService {
  private readonly logger = new Logger(DomainEventBusService.name);

  constructor(private readonly eventEmitter: EventEmitter2) {}

  /**
   * Émet un événement de domaine `MatchResultRecorded`.
   * Les abonnés sont appelés de manière asynchrone et isolée : l'échec d'un abonné
   * ne fait pas échouer les autres ni l'appel à cette fonction.
   *
   * @param data Données du résultat enregistré.
   * @returns L'ID unique de l'événement généré.
   */
  emitMatchResultRecorded(
    data: Omit<MatchResultRecorded, "eventType" | "eventId" | "timestamp">,
  ): string {
    const eventId = randomUUID();
    const event: MatchResultRecorded = {
      ...data,
      eventType: "MatchResultRecorded",
      eventId,
      timestamp: new Date(),
    };

    this.logger.debug(
      {
        eventId,
        matchId: event.matchId,
        tournamentId: event.tournamentId,
        isCorrection: event.isCorrection,
        source: event.source,
      },
      "Émission de MatchResultRecorded",
    );

    // Émet l'événement de manière asynchrone.
    // EventEmitter2 appelle les listeners en parallèle et capture les erreurs.
    this.eventEmitter.emit(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, event);

    return eventId;
  }
}
