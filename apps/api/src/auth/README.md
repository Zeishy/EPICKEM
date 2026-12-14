# Auth Module

Module d'authentification pour l'API NestJS. Fournit l'enregistrement, la connexion et la gestion des tokens JWT.

## Contenu

```
auth/
├── auth.controller.ts       # Endpoints HTTP
├── auth.service.ts          # Logique métier (hashing, validation, JWT)
├── auth.module.ts           # Module NestJS
├── dto/
│   ├── register.dto.ts      # Schéma d'inscription
│   ├── login.dto.ts         # Schéma de connexion
│   └── login-response.dto.ts # Schéma de réponse login
├── guards/
│   └── jwt-auth.guard.ts    # Guard pour protéger les routes
├── strategies/
│   └── jwt.strategy.ts      # Stratégie Passport JWT
└── __tests__/
    └── auth.integration.test.ts
```

## Endpoints

| Méthode | Route            | Public | Description                     |
| ------- | ---------------- | ------ | ------------------------------- |
| POST    | `/auth/register` | ✅     | Créer un nouveau compte         |
| POST    | `/auth/login`    | ✅     | Se connecter et recevoir un JWT |
| POST    | `/auth/logout`   | ❌     | Se déconnecter                  |
| POST    | `/auth/me`       | ❌     | Obtenir ses infos utilisateur   |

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

### Connexion

```bash
curl -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "john@example.com",
    "password": "SecurePass123"
  }'
```

**Réponse :**

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "...",
    "pseudo": "JohnDoe",
    "email": "john@example.com",
    "role": "UTILISATEUR"
  }
}
```

### Utiliser le token

```bash
curl -X POST http://localhost:3000/auth/me \
  -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
```

## Sécurité

- **Hachage** : Argon2id (100ms par tentative)
- **Validation** : Email unique, password fort (8+ chars, majuscule, minuscule, chiffre)
- **Rate limiting** : 5 tentatives max, 15min de verrouillage
- **JWT** : Expiration 24h, signature avec secret

## Tests

```bash
# Exécuter les tests du module auth
pnpm -F @epickem/api test -- auth

# Ou tous les tests de l'API
pnpm -F @epickem/api test
```

## Configuration

```bash
# .env
JWT_SECRET=your-secret-key-here
PORT=3000
DATABASE_URL=postgresql://epickem:epickem@localhost:5432/epickem
```
