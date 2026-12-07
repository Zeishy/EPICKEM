# Socle API (#15)

## Overview

L'API est construite avec :

- **NestJS** : Framework full-featured pour des APIs robustes et scalables
- **Pino** : Logger performant avec output lisible en développement
- **Zod** : Validation de schémas partagés entre packages
- **TypeScript** : Typage strict pour la maintenabilité
- **Prisma** : ORM pour PostgreSQL

## Architecture

### Structure NestJS

- **Modules** : Encapsulation logique des features (AppModule, HealthModule)
- **Controllers** : Réception et réponse HTTP
- **Services** : Logique métier
- **Filters** : Gestion centralisée des exceptions
- **Interceptors** : Logging et transformation des requêtes/réponses
- **Pipes** : Validation des données (Zod)

### Endpoints actuels

#### `GET /health`

Healthcheck de l'API.

**Response (200):**

```json
{
  "status": "ok",
  "timestamp": "2026-12-07T14:21:04.394Z",
  "uptime": 2.807
}
```

#### `GET /docs`

Swagger UI + OpenAPI 3.0 auto-générée. Découverte complète des endpoints avec schémas.

## Gestion des erreurs

Toutes les erreurs suivent le format commun :

```json
{
  "statusCode": 404,
  "timestamp": "2026-12-07T14:21:04.394Z",
  "path": "/route-inexistante",
  "message": "Endpoint non trouvé",
  "error": "NotFound"
}
```

**Comportement:**

- **Erreurs 4xx** : Message et type d'erreur spécifiques exposés au client
- **Erreurs 5xx** : Message générique (`"Une erreur interne s'est produite"`) ; détails complets loggés en Pino côté serveur
- Pas d'exposition de détails techniques (ORM, noms de colonnes, etc.)

## Validation avec Zod

Les schémas sont définis dans `packages/shared/src/api.ts` et partagés par tous les packages :

```typescript
export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  timestamp: z.string().datetime(),
  uptime: z.number(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
```

Réutilisable dans :

- L'API (validation des réponses via le filter d'exceptions)
- Le frontend (typage des appels API)
- Le mobile (typage des appels API)

Un pipe Zod peut valider les payloads d'entrée.

## Logging

Pino produit des logs JSON en production et des logs lisibles en développement.

**Production (JSON):**

```json
{
  "level": 30,
  "time": "2026-12-07T14:21:04394",
  "pid": 1234,
  "hostname": "api",
  "msg": "API démarrée sur http://localhost:3000"
}
```

**Développement (lisible):**

```
[14:21:04] INFO: API démarrée sur http://localhost:3000
```

Les erreurs serveur (5xx) sont toujours loggées avec la stack complète en Pino, même si un message générique est renvoyé au client.

## Configuration d'environnement

- `NODE_ENV`: `development` | `production` (défaut: development)
- `PORT`: Port d'écoute (défaut: 3000)

## Prochaines étapes

Le socle actuel implémente la structure NestJS conforme à l'ADR-001. Les prochaines issues ajouteront :

- Authentification (#17)
- Rôles et permissions (#18)
- CRUD tournois (#20)
- Endpoints pour chaque feature du moteur

## Development

```bash
# Mode watch
pnpm dev

# Build
pnpm build

# Production
pnpm start

# Tests
pnpm test

# Lint & typecheck
pnpm lint
pnpm typecheck

# Prisma
pnpm prisma:generate
pnpm prisma:migrate
pnpm prisma:deploy
pnpm db:migrate
```

## Tests

Les tests sont lancés avec Vitest + Supertest :

```bash
pnpm test                # Lancer tous les tests
pnpm test:cov           # Avec couverture
```

Les tests valident :

- `/health` retourne un `HealthResponse` conforme au schéma
- Les erreurs retournent un `ErrorResponse` conforme au schéma
- Swagger UI est disponible
- Les timestamps sont en ISO 8601
