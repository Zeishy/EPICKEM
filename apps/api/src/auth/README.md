# Module d'authentification

Système d'authentification avec JWT pour l'API NestJS. Fournit l'enregistrement, la connexion et la gestion des tokens.

## Contenu

```
auth/
├── auth.controller.ts       # Endpoints HTTP
├── auth.service.ts          # Logique métier (hashing, validation, JWT)
├── auth.module.ts           # Configuration du module NestJS
├── auth.schemas.ts          # Schémas de validation Zod
├── auth.types.ts            # Types TypeScript
├── dto/
│   └── login-response.dto.ts # Type de réponse pour Swagger
├── guards/
│   └── jwt-auth.guard.ts    # Guard pour protéger les routes
├── strategies/
│   └── jwt.strategy.ts      # Stratégie Passport JWT
└── __tests__/
    └── auth.integration.test.ts
```

## Endpoints

| Méthode | Route            | Public | Description                           |
| ------- | ---------------- | ------ | ------------------------------------- |
| POST    | `/auth/register` | ✅     | Créer un nouveau compte               |
| POST    | `/auth/login`    | ✅     | Se connecter et recevoir un JWT (24h) |
| POST    | `/auth/logout`   | ❌     | Se déconnecter (côté client)          |
| GET     | `/auth/me`       | ❌     | Récupérer les infos utilisateur       |

## Utilisation

### Inscription

```bash
curl -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "pseudo": "JohnDoe",
    "email": "john@example.com",
    "password": "SecurePass123"
  }'
```

**Réponse (201 Created):**

```json
{
  "id": "cljq4z5k80000qz088z4z4z4z",
  "pseudo": "JohnDoe",
  "email": "john@example.com",
  "role": "UTILISATEUR"
}
```

### Connexion

```bash
curl -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "john@example.com",
    "password": "SecurePass123"
  }'
```

**Réponse (200 OK):**

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "cljq4z5k80000qz088z4z4z4z",
    "pseudo": "JohnDoe",
    "email": "john@example.com",
    "role": "UTILISATEUR"
  }
}
```

### Récupérer l'utilisateur courant

```bash
curl -X GET http://localhost:3000/auth/me \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
```

**Réponse (200 OK):**

```json
{
  "id": "cljq4z5k80000qz088z4z4z4z",
  "pseudo": "JohnDoe",
  "email": "john@example.com",
  "role": "UTILISATEUR"
}
```

### Déconnexion

```bash
curl -X POST http://localhost:3000/auth/logout \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
```

**Réponse (200 OK):**

```json
{
  "message": "Logged out successfully"
}
```

## Sécurité

### Hachage de mot de passe

- **Algorithme:** Argon2id
- **Temps:** ~100ms par tentative
- **Coût:** Résiste aux attaques GPU et brute-force

### Validation

- **Email:** Doit être unique et valide
- **Pseudo:** 3-50 caractères, unique
- **Mot de passe:** Minimum 8 caractères avec majuscule + minuscule + chiffre

### Rate Limiting

- **Limite:** 5 tentatives échouées par 15 minutes
- **Status:** 429 Too Many Requests après dépassement
- **Protection:** Prévient les attaques par dictionnaire

### Prévention des attaques par timing

- Vérification d'argon2 même si l'utilisateur n'existe pas
- Consommation de temps identique dans tous les cas
- Empêche l'énumération des comptes existants

### JWT

- **Expiration:** 24h
- **Signature:** Avec la clé secrète (`JWT_SECRET`)
- **Transport:** En-tête `Authorization: Bearer <token>`

## Tests

```bash
# Exécuter les tests du module auth
pnpm -F @epickem/api test -- auth

# Ou tous les tests de l'API
pnpm -F @epickem/api test
```

## Configuration

Définis les variables d'environnement dans `.env`:

```bash
JWT_SECRET=your-secret-key-change-in-production
PORT=3000
NODE_ENV=development
DATABASE_URL=postgresql://epickem:epickem@localhost:5432/epickem
```

### Remarques

- `JWT_SECRET` doit être défini avant le démarrage de l'application
- En production, utilise une clé secrète forte et unique
- Ne partage jamais `JWT_SECRET`
