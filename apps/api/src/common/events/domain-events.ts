/**
 * Événements de domaine pour la plateforme EPICKEM.
 * Modélisent les événements métier qui déclenchent des mécaniques dans le système.
 * Conformes à ADR-003 : chaque source de résultat émet le même événement.
 */

/**
 * Événement de domaine émis quand un résultat de match est enregistré ou corrigé.
 * Déclenche le recalcul en cascade : arbre, qualifiés, points, classements.
 * Se conforme à l'ADR-003 et l'ADR-004 :
 * - Point de passage obligé des quatre sources (saisie admin, déclaration participants, import, start.gg).
 * - L'événement porte matchId ; les abonnés relisent la BD pour le détail des manches (source de vérité).
 * - Les abonnés s'exécutent en parallèle et isolés : l'échec d'un n'impacte pas les autres.
 */
export interface MatchResultRecorded {
  /** Événement type pour discriminer les événements de domaine. */
  eventType: "MatchResultRecorded";

  /** Identifiant unique de l'événement (UUID). */
  eventId: string;

  /** Horodatage ISO 8601 de l'événement. */
  timestamp: Date;

  /** Identifiant du match dont le résultat est enregistré (clé d'accès aux manches en BD). */
  matchId: string;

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
