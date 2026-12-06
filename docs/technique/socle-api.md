# Socle API (#15)

## Overview

L'API est construite avec :

- **Express.js** : Framework HTTP minimaliste et flexible
- **Pino** : Logger performant avec output lisible en développement
- **Zod** : Validation de schémas partagés entre packages
- **TypeScript** : Typage strict pour la maintenabilité

## Architecture

### Endpoints actuels

#### `/health` (GET)

Healthcheck de l'API.

**Response (200):**

```json
{
  "status": "ok",
  "timestamp": "2026-12-06T21:24:47.524Z",
  "uptime": 2.807
}
```

#### `/docs` (GET)

OpenAPI 3.0 au format JSON. Permet de découvrir tous les endpoints disponibles.

**Response (200):**

```json
{
  "openapi": "3.0.0",
  "info": { ... },
  "paths": { ... }
}
```

### Gestion des erreurs

Toutes les erreurs suivent le format commun :

```json
{
  "statusCode": 404,
  "timestamp": "2026-12-06T21:24:47.524Z",
  "path": "/route-inexistante",
  "message": "Endpoint non trouvé",
  "error": "NotFound"
}
```

Les erreurs sont loggées via Pino en mode développement.

## Validation avec Zod

Les schémas sont définis dans `packages/shared/src/api.ts` :

```typescript
export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  timestamp: z.string().datetime(),
  uptime: z.number(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
```

Ces schémas peuvent être réutilisés dans :

- L'API pour valider les réponses
- Le frontend pour typer les appels API
- Le mobile pour la même raison

## Logging

Pino produit des logs JSON en production et des logs lisibles en développement :

**Production (JSON):**

```json
{ "level": 20, "time": "2026-12-06T21:24:47.524Z", "msg": "API démarrée sur http://localhost:3000" }
```

**Développement (lisible):**

```
[21:24:47.524] INFO: API démarrée sur http://localhost:3000
```

## Prochaines étapes

Le socle actuel est minimaliste mais fonctionnel. Les prochaines issues (#17, #18, #20, etc.) ajouteront :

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
pnpm lint
pnpm typecheck
```
