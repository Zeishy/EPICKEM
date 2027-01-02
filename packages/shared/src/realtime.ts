import { z } from "zod";

/**
 * Contrat du temps réel (#40), partagé par la passerelle Socket.IO de l'API et par le client web
 * et mobile : un nom d'événement ou une forme de message ne s'écrit qu'ici.
 */

/** Espace de noms Socket.IO : `https://api.exemple/realtime`. */
export const REALTIME_NAMESPACE = "/realtime";

/** Messages du client vers le serveur. Le serveur accuse réception avec un `SubscriptionAck`. */
export const REALTIME_COMMANDS = {
  SUBSCRIBE: "subscribe",
  UNSUBSCRIBE: "unsubscribe",
} as const;

/** Ce qu'un client peut suivre. */
export const RealtimeTopicSchema = z.strictObject({
  type: z.enum(["tournoi", "match"]),
  id: z.string().cuid(),
});

export type RealtimeTopic = z.infer<typeof RealtimeTopicSchema>;

export type SubscriptionAck =
  | { ok: true }
  /** `NOT_FOUND` couvre aussi un tournoi sur invitation, comme le 404 de l'API. */
  | { ok: false; error: "INVALID_TOPIC" | "NOT_FOUND" | "INTERNAL_ERROR" };

/** Message d'erreur de connexion quand le jeton est invalide ou expiré. */
export const REALTIME_UNAUTHORIZED = "UNAUTHORIZED";

/** Messages du serveur vers le client. */
export const REALTIME_EVENTS = {
  MATCH_RESULT_RECORDED: "match:result_recorded",
} as const;

/**
 * Le résultat d'un match a été saisi ou corrigé. Le message dit ce qui a changé, pas la nouvelle
 * valeur : le client relit le match par l'API, qui applique les droits d'accès. L'auteur de la
 * saisie et la raison d'une correction ne sont pas diffusés.
 */
export interface MatchResultRecordedMessage {
  type: typeof REALTIME_EVENTS.MATCH_RESULT_RECORDED;
  eventId: string;
  tournoiId: string;
  matchId: string;
  correction: boolean;
  /** ISO 8601. */
  date: string;
}

/** Tout message du serveur. Chacun porte les identifiants des sujets qu'il concerne. */
export type RealtimeMessage = MatchResultRecordedMessage;
