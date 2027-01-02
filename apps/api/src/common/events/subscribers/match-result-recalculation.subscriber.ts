import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { DOMAIN_EVENTS } from "../domain-events.js";
import type { MatchResultRecorded } from "../domain-events.js";

/**
 * Abonné (subscriber) pour les événements `MatchResultRecorded`.
 * Déclenche le recalcul en cascade : arbre, qualifiés, points, classements.
 * Conformité ADR-003 : découplé de la source du résultat.
 *
 * L'échec de ce subscriber ne fait pas échouer l'enregistrement du résultat.
 * Les erreurs sont loguées et les abonnés ultérieurs sont appelés.
 */
@Injectable()
export class MatchResultRecalculationSubscriber {
  private readonly logger = new Logger(MatchResultRecalculationSubscriber.name);

  /**
   * Reçoit un événement `MatchResultRecorded` et déclenche le recalcul en cascade.
   * Cette méthode s'exécute de manière **asynchrone et isolée** :
   * - Son échec n'impacte pas les autres subscribers ni l'émission de l'événement.
   * - Les erreurs sont loguées mais ne remontent pas à l'appelant.
   * - Conformité ADR-004 : fire-and-forget avec isolation.
   *
   * @param event Événement MatchResultRecorded émis par une source quelconque.
   */
  @OnEvent(DOMAIN_EVENTS.MATCH_RESULT_RECORDED)
  // eslint-disable-next-line @typescript-eslint/require-await
  async handleMatchResultRecorded(event: MatchResultRecorded): Promise<void> {
    this.logger.debug(
      {
        eventId: event.eventId,
        matchId: event.matchId,
        tournamentId: event.tournamentId,
        isCorrection: event.isCorrection,
        source: event.source,
      },
      "Réception de MatchResultRecorded - début du recalcul",
    );

    try {
      // L'arbre de l'étape et son cache (qui joue quel match) ne sont plus recalculés ici : la
      // saisie des résultats (#32) le fait de façon synchrone, dans sa propre transaction, comme
      // l'exige l'ADR-003. Voir la mise à jour de l'ADR-004. Cet abonné garde ce qui peut attendre :
      // TODO: à brancher avec les issues concernées.
      // 1. Désignation des qualifiés et génération de l'étape suivante (#29, partie B)
      // 2. Recalcul des points des pronostics (#45) - await appel
      // 3. Recalcul des points des Pick'em - await appel
      // 4. Recalcul des classements des spectateurs et groupes (#47) - await appel
      // 5. Enregistrement des variations dans l'historique (#64) - await appel
      // 6. Diffusion des changements en temps réel (WebSocket, #40) - await appel

      this.logger.log(
        {
          eventId: event.eventId,
          matchId: event.matchId,
          tournamentId: event.tournamentId,
        },
        "Recalcul en cascade complété avec succès",
      );
    } catch (error) {
      // L'échec du recalcul est loggé mais ne fait pas échouer l'enregistrement.
      // ADR-004 : La source du résultat reste stable ; l'administrateur sera notifié
      // d'une divergence éventuelle lors du prochain contrôle (#66 audit).
      // Les logs structurés (eventId, matchId) permettent de tracer la causalité.
      this.logger.error(
        {
          eventId: event.eventId,
          matchId: event.matchId,
          tournamentId: event.tournamentId,
          error: error instanceof Error ? error.message : "Erreur inconnue",
        },
        "Erreur lors du recalcul en cascade - résultat enregistré mais recalcul en attente",
      );
    }
  }
}
