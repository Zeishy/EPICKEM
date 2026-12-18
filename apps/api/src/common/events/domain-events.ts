/**
 * Événements de domaine pour la plateforme EPICKEM.
 * Modélisent les événements métier qui déclenchent des mécaniques dans le système.
 * Conformes à ADR-003 : chaque source de résultat émet le même événement.
 */

/**
 * Événement de domaine émis quand un résultat de match est enregistré ou corrigé.
 * Déclenche le recalcul en cascade : arbre, qualifiés, points, classements.
 * Se conforme à l'ADR-003 et est le point de passage obligé des quatre chemins
 * d'arrivée d'un résultat : saisie admin, déclaration participants, import fichier, start.gg.
 */
export interface MatchResultRecorded {
  /** Événement type pour discriminer les événements de domaine. */
  eventType: "MatchResultRecorded";

  /** Identifiant unique de l'événement. */
  eventId: string;

  /** Horodatage ISO 8601 de l'événement. */
  timestamp: Date;

  /** Identifiant du match dont le résultat est enregistré. */
  matchId: string;

  /** Identifiant de l'étape (round) du match. */
  stageId: string;

  /** Identifiant du tournoi concerné. */
  tournamentId: string;

  /** Utilisateur qui a saisi ou corrigé le résultat. */
  authorUserId: string;

  /**
   * Indique s'il s'agit d'une correction d'un résultat antérieur.
   * true: cette saisie remplace une saisie précédente (litige, erreur, synchronisation start.gg).
   * false: saisie du résultat pour la première fois.
   */
  isCorrection: boolean;

  /**
   * Raison de la correction (optionnelle).
   * Exemple : "dispute", "sync_startgg", "data_entry_error", "external_sync".
   */
  correctionReason?: string;

  /**
   * Résultats des manches enregistrées.
   * Format : [identifiant du participant, score] pour chaque participant du match.
   */
  results: Array<{
    participantId: string;
    score: number;
  }>;

  /**
   * Métadonnées supplémentaires de la source (audit).
   * Permet de tracer d'où vient le résultat.
   */
  source: "manual" | "participant_declaration" | "file_import" | "startgg_sync";
}

/** Type disriminé pour tous les événements de domaine. */
export type DomainEvent = MatchResultRecorded;

/** Noms des événements de domaine disponibles (pour l'émission et l'écoute). */
export const DOMAIN_EVENTS = {
  MATCH_RESULT_RECORDED: "match.result.recorded",
} as const;
