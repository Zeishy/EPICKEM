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

    // Émet l'événement de manière asynchrone avec isolation totale des abonnés.
    // On récupère les listeners directement et on les appelle via Promise.allSettled()
    // pour garantir que chaque abonné est isolé : un rejet ne fait échouer que cet abonné.
    // Fire-and-forget : on attend pas le résultat, juste le lancement.
    void Promise.allSettled(
      this.eventEmitter
        .listeners(DOMAIN_EVENTS.MATCH_RESULT_RECORDED)
        .map((fn) => Promise.resolve().then(() => fn(event))),
    )
      .then((results) => {
        const fulfilled = results.filter((r) => r.status === "fulfilled").length;
        const rejected = results.filter((r) => r.status === "rejected").length;

        this.logger.debug(
          {
            eventId,
            matchId: event.matchId,
            tournamentId: event.tournamentId,
            abonnésRéussis: fulfilled,
            abonnésEchoués: rejected,
          },
          `Recalcul en cascade : ${fulfilled} réussi(s), ${rejected} échoué(s)`,
        );

        // Log chaque erreur d'abonné pour la traçabilité
        results.forEach((result, index) => {
          if (result.status === "rejected") {
            this.logger.warn(
              {
                eventId,
                matchId: event.matchId,
                tournamentId: event.tournamentId,
                abonnéIndex: index,
                error:
                  result.reason instanceof Error ? result.reason.message : String(result.reason),
              },
              "Abonné a échoué mais autres continuent (isolation garantie)",
            );
          }
        });
      })
      .catch((err) => {
        // Capture les erreurs du callback .then lui-même (logger saturé, etc.)
        // pour éviter les unhandled rejections
        this.logger.error(
          {
            eventId,
            error: err instanceof Error ? err.message : String(err),
          },
          "Erreur lors du traitement des résultats d'abonnés",
        );
      });

    return eventId;
  }
}
