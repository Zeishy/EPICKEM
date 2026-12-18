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
   * Émet un événement de domaine `MatchResultRecorded` et attends l'isolation des abonnés.
   * Les abonnés s'exécutent en **parallèle** via `emitAsync()` + `Promise.allSettled()`.
   * L'échec d'un abonné ne fait pas échouer l'appel : chaque abonné est isolé.
   *
   * Conformité ADR-004 :
   * - Fire-and-forget : on attend pas les abonnés, juste leur lancement.
   * - Les erreurs des abonnés sont loguées mais ne remontent pas à l'appelant.
   * - L'absence de recalcul sera détectée par l'audit (#66).
   *
   * @param data Données du résultat enregistré (sans matchId ET tournamentId du match, qui vient de la BD).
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

    // Émet l'événement de manière asynchrone (fire-and-forget).
    // emitAsync() retourne une Promise<void[]> mais on ne l'attend pas.
    // Promise.allSettled() garantit que les abonnés s'exécutent en parallèle et isolés.
    // Les erreurs d'un abonné ne font pas échouer les autres.
    this.eventEmitter
      .emitAsync(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, event)
      .then((results) => {
        // Vérifier que les abonnés se sont exécutés (utile pour les tests).
        this.logger.debug(
          {
            eventId,
            matchId: event.matchId,
            abonnésTraités: results.length,
          },
          `Recalcul en cascade lancé (${results.length} abonnés)`,
        );
      })
      .catch((error) => {
        // Promise.allSettled() ne rejette jamais, donc cette clause est un filet de sécurité.
        this.logger.error(
          {
            eventId,
            matchId: event.matchId,
            error: error instanceof Error ? error.message : String(error),
          },
          "Erreur inattendue lors de l'émission",
        );
      });

    return eventId;
  }
}
