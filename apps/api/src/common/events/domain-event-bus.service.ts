import { Injectable, Logger } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { randomUUID } from "node:crypto";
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
   * Émet un événement de domaine `MatchResultRecorded` avec isolation des abonnés.
   * Les abonnés s'exécutent en **parallèle** et sont **isolés** les uns des autres.
   * L'échec d'un abonné ne fait pas échouer les autres ni l'émission elle-même.
   *
   * Conformité ADR-004 :
   * - Fire-and-forget : on attend pas les abonnés, juste leur lancement
   * - Promise.allSettled() garantit l'isolation
   * - Les erreurs des abonnés sont loguées mais ne remontent pas à l'appelant
   * - L'absence de recalcul sera détectée par un audit futur
   *
   * @param data Données du résultat enregistré
   * @returns L'ID unique de l'événement généré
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

    // Émet l'événement de manière asynchrone avec isolation totale des abonnés
    // emitAsync() retourne un tableau de Promises
    // Promise.allSettled() attend toutes les promesses et capture les rejets
    // Chaque abonné peut rejeter sans affecter les autres
    this.eventEmitter
      .emitAsync(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, event)
      .then((promises) =>
        Promise.allSettled(promises).then((results) => {
          // Log des résultats: succès et rejets sont tous capturés
          const fulfilled = results.filter((r) => r.status === "fulfilled").length;
          const rejected = results.filter((r) => r.status === "rejected").length;

          this.logger.debug(
            {
              eventId,
              matchId: event.matchId,
              abonnésRéussis: fulfilled,
              abonnésEchoués: rejected,
            },
            `Recalcul en cascade lancé (${fulfilled} réussis, ${rejected} échoués)`,
          );

          // Log chaque erreur d'abonné pour le monitoring
          results.forEach((result, index) => {
            if (result.status === "rejected") {
              this.logger.warn(
                {
                  eventId,
                  matchId: event.matchId,
                  abonnéIndex: index,
                  error:
                    result.reason instanceof Error ? result.reason.message : String(result.reason),
                },
                "Abonné a échoué mais autres continuent",
              );
            }
          });
        }),
      )
      .catch((error) => {
        // Cette clause ne devrait jamais être atteinte (allSettled ne rejette pas)
        // mais c'est un filet de sécurité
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
