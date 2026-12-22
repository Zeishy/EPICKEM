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
├── decorators/
│   ├── public.decorator.ts  # @Public() : route accessible sans jeton
│   └── roles.decorator.ts   # @Roles(...) : route restreinte à des rôles
├── dto/
│   └── login-response.dto.ts # Type de réponse pour Swagger
├── guards/
│   ├── jwt-auth.guard.ts    # Exige un jeton, sauf sur @Public()
│   ├── optional-jwt-auth.guard.ts # Authentifie si un jeton est présent, sans l'exiger
│   └── roles.guard.ts       # Vérifie le rôle exigé par @Roles(...)
├── strategies/
│   └── jwt.strategy.ts      # Stratégie Passport JWT
└── __tests__/
    ├── auth.integration.test.ts
    ├── jwt-auth.guard.test.ts
    ├── optional-jwt-auth.guard.test.ts
    └── roles.guard.test.ts
```

`JwtAuthGuard` et `RolesGuard` sont enregistrés globalement dans `AppModule` ; `OptionalJwtAuthGuard` se pose route par route. Voir [Rôles et permissions](#rôles-et-permissions).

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
  "message": "Déconnecté avec succès"
}
```

## Rôles et permissions

Les trois rôles du sujet ne sont pas trois valeurs en base. `Utilisateur.role` n'en porte que deux, et le troisième se déduit :

| Rôle               | D'où il vient                      | Comment on le vérifie                  |
| ------------------ | ---------------------------------- | -------------------------------------- |
| **Administrateur** | `Utilisateur.role = ADMIN`         | `@Roles(Role.ADMIN)`                   |
| **Spectateur**     | Tout utilisateur connecté          | Route authentifiée, sans `@Roles(...)` |
| **Joueur**         | L'utilisateur a un profil `Joueur` | Reste à faire, avec #30 et #31         |

Un spectateur est donc simplement un utilisateur connecté : c'est ce qui fait que **tout utilisateur connecté peut pronostiquer**, sans rôle particulier à accorder. Aucune migration n'a été nécessaire pour ça.

### Protégé par défaut

`JwtAuthGuard` et `RolesGuard` sont enregistrés globalement dans `AppModule`, dans cet ordre :

```ts
providers: [
  { provide: APP_GUARD, useClass: JwtAuthGuard },
  { provide: APP_GUARD, useClass: RolesGuard },
],
```

Conséquence : **une nouvelle route est protégée sans rien écrire**. Une route oubliée répond 401, elle ne s'ouvre pas en silence. C'est le choix important de #18 — l'inverse (protéger route par route) laisse passer les oublis, et un oubli sur une route d'écriture est une faille.

Deux décorateurs pour s'en écarter :

| Décorateur           | Effet                      | Où il sert aujourd'hui                     |
| -------------------- | -------------------------- | ------------------------------------------ |
| `@Public()`          | Répond sans jeton          | `/auth/register`, `/auth/login`, `/health` |
| `@Roles(Role.ADMIN)` | Restreint aux rôles listés | Les routes d'administration à venir        |

Les deux se posent sur une méthode ou sur une classe entière ; celui de la méthode l'emporte.

### « Public » ne veut pas dire « anonyme »

Passport est interrogé sur **toutes** les routes, y compris celles marquées `@Public()`. Une route publique reçoit donc `req.user` quand l'appelant présente un jeton valide, et `undefined` sinon. Un jeton expiré ou malformé y est traité comme une absence de jeton, pour qu'une route ouverte à tous le reste.

C'est ce qui permet à une route consultable sans compte d'adapter sa réponse à celui qui la demande :

```ts
@Public()
@Get()
async list(@Req() req: ExpressRequest) {
  const user = req.user as AuthUser | undefined;
  // user est renseigné pour un administrateur connecté, undefined pour un visiteur
}
```

Sans ce comportement, `@Public()` rendrait `req.user` définitivement vide et toute règle de visibilité écrite en aval serait inopérante — la liste des tournois ne montrerait jamais autre chose que le contenu public, y compris à un administrateur.

`OptionalJwtAuthGuard` exprime la même intention de façon explicite, pour une route dont on veut dire noir sur blanc que l'authentification est facultative :

```ts
@Public()
@UseGuards(OptionalJwtAuthGuard)
@Get()
async list(@Req() req: ExpressRequest) { ... }
```

**`@Public()` reste indispensable** : les guards globaux s'exécutent _avant_ ceux de la route, donc sans lui le `JwtAuthGuard` global refuse la requête en 401 avant que `OptionalJwtAuthGuard` n'ait son mot à dire.

### Pour les routes d'administration

Rien à importer côté guard, seulement le décorateur :

```ts
import { Roles } from "../auth/decorators/index.js";
import { Role } from "@prisma/client";

@Roles(Role.ADMIN)
@Post()
async create(@Body(new ZodValidationPipe(MonSchema)) input: MonInput) { ... }
```

L'utilisateur authentifié est sur `req.user`, au format `AuthUser` (`auth.types.ts`) : **`id`, `email`, `pseudo`, `role`**. Attention, ce n'est pas la forme du payload JWT — `sub` est le nom du champ _dans le jeton_, pas dans `req.user`.

### Réponses

| Situation                                           | Statut |
| --------------------------------------------------- | ------ |
| Jeton absent, invalide ou expiré                    | 401    |
| Jeton valide mais rôle insuffisant                  | 403    |
| Route `@Roles(...)` sans utilisateur sur la requête | 403    |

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
