# Temps réel

L'API prévient les clients connectés dès qu'un résultat est saisi ou corrigé (#40), par [Socket.IO](https://socket.io/docs/v4/). La passerelle est un abonné du bus d'événements de domaine ([ADR-004](../adr/004-domain-event-bus.md)).

| Élément                    | Rôle                                                              |
| -------------------------- | ----------------------------------------------------------------- |
| `packages/shared`          | Contrat : noms des événements, forme des messages (`realtime.ts`) |
| `apps/api/src/realtime`    | Passerelle Socket.IO et adaptateur Redis                          |
| `packages/realtime-client` | Client partagé par le web et le mobile                            |

## Utiliser le client

```typescript
import { RealtimeClient } from "@epickem/realtime-client";

const realtime = new RealtimeClient({
  url: "http://localhost:3000",
  token: () => session.accessToken, // facultatif
});

const quitter = realtime.subscribeTournoi(
  tournoiId,
  (message) => rechargerMatch(message.matchId),
  (erreur) => console.warn("Abonnement refusé", erreur),
);
realtime.onReconnect(() => rechargerTournoi(tournoiId));

await realtime.connect();
// … puis
quitter();
realtime.disconnect();
```

- **Abonnements.** `subscribeTournoi` suit tous les matchs d'un tournoi, `subscribeMatch` un seul. Ils peuvent se poser avant `connect()`, et renvoient la fonction qui y met fin.
- **Reconnexion.** Automatique et sans limite d'essais ; les abonnements sont rejoués. Les messages émis pendant la coupure sont perdus : `onReconnect` est le moment de recharger les données.
- **`connect()`** attend le serveur en cas de panne passagère. Il n'est rejeté que si le serveur refuse le jeton (`UNAUTHORIZED`), ou si `disconnect()` est appelé avant.
- **Jeton.** Une fonction est rappelée à chaque connexion, pour fournir un jeton renouvelé.

## Messages

| Événement               | Quand                                     | Envoyé à                        |
| ----------------------- | ----------------------------------------- | ------------------------------- |
| `match:result_recorded` | Résultat d'un match enregistré ou corrigé | Abonnés du match, et du tournoi |

```json
{
  "type": "match:result_recorded",
  "eventId": "uuid…",
  "tournoiId": "cuid…",
  "matchId": "cuid…",
  "correction": false,
  "date": "2026-12-30T12:00:00.000Z"
}
```

Le message dit ce qui a changé, pas la nouvelle valeur : le client relit le match par l'API. L'auteur de la saisie et la raison d'une correction ne sont pas diffusés.

C'est le seul événement, parce que c'est le seul que le bus émet aujourd'hui. Pour en ajouter un : l'émettre depuis le service concerné, ajouter sa forme à `packages/shared/src/realtime.ts`, puis un `@OnEvent` dans la passerelle.

## Droits d'accès

- **Identité.** Elle vient du JWT (`auth.token`), vérifié à la connexion avec le même secret que l'API. Aucun autre champ envoyé par le client n'est lu.
- **Sans jeton**, la connexion est anonyme et ne suit que les tournois publics. **Un jeton invalide ou expiré** est refusé.
- **À chaque abonnement**, le serveur vérifie que le tournoi existe et que l'appelant peut le voir. Un tournoi sur invitation répond `NOT_FOUND` à un non-admin, comme l'API.
- **Room `user:<id>`** : le serveur y place lui-même l'utilisateur authentifié. Elle ne se demande pas, et rien n'y est encore envoyé.

## Protocole

Espace de noms `/realtime`. Le client envoie `subscribe` ou `unsubscribe` avec `{ "type": "tournoi" | "match", "id": "cuid…" }`, et reçoit `{ "ok": true }` ou `{ "ok": false, "error": "INVALID_TOPIC" | "NOT_FOUND" | "INTERNAL_ERROR" }`.

## Configuration

| Variable     | Rôle                                                                                                 |
| ------------ | ---------------------------------------------------------------------------------------------------- |
| `REDIS_URL`  | Relie plusieurs instances de l'API. Absente : une seule instance, avec un avertissement au démarrage |
| `WEB_ORIGIN` | Origines web autorisées (CORS), séparées par des virgules. Par défaut `http://localhost:5173`        |

Si Redis tombe, chaque instance continue de servir ses propres clients, et la liaison reprend à son retour.

## Limites connues

- **Pas de room par groupe.** Les groupes privés (#67) n'existent pas encore dans le modèle de données : rien ne permet de vérifier qui en est membre.
- **Droits vérifiés à l'abonnement seulement.** Un tournoi qui passe sur invitation garde ses abonnés déjà connectés ; ils ne reçoivent que des identifiants.
