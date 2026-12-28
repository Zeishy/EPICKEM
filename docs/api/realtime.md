# Real-Time Events Distribution (Issue #40)

Ce document décrit l'implémentation du système de distribution d'événements en temps réel via Socket.IO pour l'application EPICKEM.

## Architecture

### Composants

1. **RealtimeGateway** (apps/api/src/realtime/realtime.gateway.ts)
   - WebSocket gateway NestJS utilisant Socket.IO
   - Gère les connexions/déconnexions clients
   - Écoute les événements du domaine via @nestjs/event-emitter
   - Émet les événements aux clients appropriés via des rooms

2. **RealtimeClient** (packages/realtime-client/realtime.client.ts)
   - Client JavaScript/TypeScript pour web et mobile
   - Gère la connexion au serveur Socket.IO
   - Fournit des méthodes pour s'abonner/désabonner aux rooms
   - Écoute les événements du domaine et reconstruit l'état

3. **RealtimeModule** (apps/api/src/realtime/realtime.module.ts)
   - Module NestJS qui enregistre RealtimeGateway
   - Registré dans AppModule

## Utilisation

### Serveur (NestJS API)

```typescript
import { RealtimeGateway } from "@/realtime";
import { EventEmitter2 } from "@nestjs/event-emitter";

// Le gateway écoute automatiquement les événements du domaine
// Exemple d'événement émis:
this.eventEmitter.emit("match.started", {
  matchId: "match-123",
  tournoiId: "tournoi-123",
  startedAt: new Date(),
});

// Le gateway émet l'événement aux clients connectés:
// - Clients abonnés à match:match-123
// - Clients abonnés à tournoi:tournoi-123
```

### Client (Web/Mobile)

```typescript
import { RealtimeClient } from "@epickem/realtime-client";

// Création du client
const realtime = new RealtimeClient({
  url: "ws://localhost:3000/realtime",
  token: "your-jwt-token",
  reconnection: true,
  reconnectionAttempts: 5,
});

// Connexion
await realtime.connect();

// S'abonner à un tournoi
const unsubscribeTournoi = realtime.subscribeTournoi("tournoi-123", (data) => {
  console.log("Tournoi event:", data);
});

// S'abonner à un match
const unsubscribeMatch = realtime.subscribeMatch("match-123", (data) => {
  console.log("Match event:", data);
});

// Écouter des événements spécifiques du domaine
realtime.onTournoiStarted((data) => {
  console.log("Tournament started:", data);
});

realtime.onMatchCompleted((data) => {
  console.log("Match completed:", data);
});

realtime.onPronosticScored((data) => {
  console.log("Pronostic scored:", data);
});

// Se désabonner
unsubscribeTournoi();
unsubscribeMatch();
realtime.unsubscribeTournoi("tournoi-123");
realtime.unsubscribeMatch("match-123");

// Se déconnecter
realtime.disconnect();
```

## Événements Supportés

### Événements Tournoi

- `tournoi:created` - Tournoi créé (émis globalement)
- `tournoi:started` - Tournoi démarré (émis à tournoi:tournoiId)
- `tournoi:completed` - Tournoi terminé (émis à tournoi:tournoiId)

### Événements Match

- `match:started` - Match démarré (émis à match:matchId et tournoi:tournoiId)
- `match:completed` - Match terminé (émis à match:matchId et tournoi:tournoiId)
- `match:result_recorded` - Résultat enregistré (émis à match:matchId et tournoi:tournoiId)

### Événements Pronostic

- `pronostic:created` - Pronostic créé (émis à match:matchId)
- `pronostic:locked` - Pronostic verrouillé (émis à match:matchId)
- `pronostic:scored` - Pronostic noté (émis à match:matchId)

## Rooms (Canaux)

Les clients peuvent s'abonner à plusieurs types de rooms:

- `user:userId` - Événements spécifiques à un utilisateur (automatique à la connexion)
- `tournoi:tournoiId` - Événements d'un tournoi
- `match:matchId` - Événements d'un match
- `groupe:groupeId` - Événements d'un groupe

## Authentification

L'authentification se fait via le JWT token passé dans la configuration du client:

```typescript
const realtime = new RealtimeClient({
  url: "ws://localhost:3000/realtime",
  token: jwt.sign({ sub: userId, email }, secret),
});
```

Le token est validé par la garde d'authentification NestJS.

## Tests

### Tests Gateway (apps/api/src/realtime/**tests**/realtime.gateway.test.ts)

Les tests couvrent:

- ✅ Connexion/déconnexion des clients
- ✅ Authentification utilisateur
- ✅ Subscriptions aux rooms (tournoi, match, groupe)
- ✅ Émission des événements du domaine
- ✅ Isolation des rooms
- ✅ Cas edge (subscriptions rapides, IDs spéciaux)
- ✅ Tests de régression (isolement rooms, événements multiples)

### Tests Client (packages/realtime-client/**tests**/realtime.client.test.ts)

Les tests couvrent:

- ✅ Connexion/déconnexion
- ✅ Authentification avec token
- ✅ Subscriptions aux rooms
- ✅ Listeners aux événements du domaine
- ✅ Gestion des erreurs (emit/subscribe sans connexion)
- ✅ Subscriptions multiples
- ✅ Régression (unsubscribe function, isolation rooms)

## Intégration avec le Domaine

### Émission d'événements depuis les Services

```typescript
// Dans tournoi.service.ts
async startTournoi(tournoiId: string) {
  // Logique métier...

  this.eventEmitter.emit("tournoi.started", {
    tournoiId,
    startedAt: new Date(),
  });
}
```

### Écoute d'événements via RealtimeGateway

Le gateway utilise `@OnEvent` pour écouter les événements du domaine:

```typescript
@OnEvent("match.started")
emitMatchStarted(data: any) {
  this.server.to(`match:${data.matchId}`).emit("match:started", data);
  if (data.tournoiId) {
    this.server.to(`tournoi:${data.tournoiId}`).emit("match:started", data);
  }
}
```

## Configuration Socket.IO

### Serveur

```typescript
@WebSocketGateway({
  namespace: "realtime",
  cors: {
    origin: "*",
    credentials: true,
  },
})
```

### Client

```typescript
io("ws://localhost:3000/realtime", {
  auth: { user: jwtPayload },
  reconnection: true,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  reconnectionAttempts: 5,
  transports: ["websocket", "polling"],
});
```

## Évolutions Futures

1. **Redis Adapter** - Pour supporter plusieurs instances du serveur API
2. **Authentification Bearer Token** - Améliorer la validation du token à la connexion
3. **Rate Limiting** - Limiter le nombre de messages par client
4. **Metrics** - Ajouter des métriques pour le nombre de connexions actives
5. **Logging** - Logs structurés pour le debug et le monitoring

## Références

- [Socket.IO Documentation](https://socket.io/docs/)
- [NestJS WebSockets](https://docs.nestjs.com/websockets/gateways)
- [@nestjs/event-emitter](https://docs.nestjs.com/recipes/event-emitter)
