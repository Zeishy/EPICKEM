# Authentification (Issue #17)

## Vue d'ensemble

L'authentification est le système qui permet aux utilisateurs de créer un compte, se connecter et se déconnecter de manière sécurisée. C'est la fondation du système car toutes les opérations sensibles en dépendent.

## Flux utilisateur

### 1. Inscription (Register)

**Endpoint :** `POST /auth/register`

**Requête :**

```json
{
  "pseudo": "JohnDoe",
  "email": "john@example.com",
  "password": "MySecure123Password"
}
```

**Validation :**

- Pseudo : 3 à 50 caractères
- Email : format valide et unique
- Password : 8 à 128 caractères, avec au moins une majuscule, une minuscule et un chiffre

**Réponse (201 Created) :**

```json
{
  "id": "cljq4z5k80000qz088z4z4z4z",
  "pseudo": "JohnDoe",
  "email": "john@example.com",
  "role": "UTILISATEUR",
  "createdAt": "2026-12-14T12:30:00.000Z",
  "updatedAt": "2026-12-14T12:30:00.000Z"
}
```

**Erreurs possibles :**

- `400 Bad Request` : Pseudo/Email invalide ou password trop faible
- `409 Conflict` : Email ou pseudo déjà utilisé

### 2. Connexion (Login)

**Endpoint :** `POST /auth/login`

**Requête :**

```json
{
  "email": "john@example.com",
  "password": "MySecure123Password"
}
```

**Réponse (200 OK) :**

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

**Erreurs possibles :**

- `401 Unauthorized` : Email ou password incorrect
- `400 Bad Request` : Trop de tentatives de connexion (rate limiting)

### 3. Déconnexion (Logout)

**Endpoint :** `POST /auth/logout`

**En-tête :**

```
Authorization: Bearer {accessToken}
```

**Réponse (200 OK) :**

```json
{
  "message": "Logged out successfully"
}
```

**Erreurs possibles :**

- `401 Unauthorized` : Token invalide ou expiré

### 4. Vérifier l'authentification (Me)

**Endpoint :** `POST /auth/me`

**En-tête :**

```
Authorization: Bearer {accessToken}
```

**Réponse (200 OK) :**

```json
{
  "id": "cljq4z5k80000qz088z4z4z4z",
  "email": "john@example.com",
  "pseudo": "JohnDoe",
  "role": "UTILISATEUR"
}
```

**Erreurs possibles :**

- `401 Unauthorized` : Token invalide ou manquant

## Sécurité

### Hachage des mots de passe

Les mots de passe sont hachés avec **Argon2id**, un algorithme moderne très résistant aux attaques par force brute :

```typescript
// À l'inscription
const hashedPassword = await argon2.hash(password, {
  type: argon2.argon2id,
});

// À la connexion
const isValid = await argon2.verify(hashedPassword, providedPassword);
```

**Propriétés :**

- Fonction à sens unique : impossible de récupérer le password depuis le hash
- Coûteux en calcul (100ms par tentative) : ralentit les attaques
- Aléatoire : même password produit des hashs différents

### Limitation des tentatives de connexion

Après 5 tentatives échouées, le compte est verrouillé pour 15 minutes :

```typescript
// Enregistrement des tentatives échouées
{
  "email": "john@example.com",
  "count": 5,
  "timestamp": 1702553400000  // Timestamp de la 1ère tentative
}

// Réponse lors du verrouillage
{
  "statusCode": 400,
  "message": "Trop de tentatives. Réessayez dans 14m52s"
}
```

### Tokens JWT

Les tokens JWT expirent après **24 heures**. Chaque requête authentifiée doit inclure le token dans l'en-tête `Authorization: Bearer {token}`.

**Payload JWT :**

```json
{
  "sub": "cljq4z5k80000qz088z4z4z4z", // User ID
  "email": "john@example.com",
  "pseudo": "JohnDoe",
  "role": "UTILISATEUR",
  "iat": 1702553400, // Issued at
  "exp": 1702639800 // Expires at (24h later)
}
```

**Stockage côté client :**

- **Web (navigateur)** : Non applicable (stateless JWT)
- **Mobile (Expo)** : Stocker dans `SecureStore`

## Données minimales

Seules ces données sont demandées lors de l'inscription :

- **Pseudo** : Identifiant public pour jouer et se faire connaître
- **Email** : Pour la connexion et les notifications
- **Password** : Pour sécuriser le compte

**Pas de données personnelles en excès :**

- Pas de numéro de téléphone
- Pas de date de naissance
- Pas d'adresse physique
- Respect du RGPD (droit à la vie privée)

## Comptes de démonstration

Les comptes de démo sont générés automatiquement par le simulateur (#48) avec le domaine réservé `@example.test` :

```
Email               Password           Rôle
────────────────────────────────────────
admin@example.test  Admin123Password   ADMIN
joueur1@example.test Joueur123Pass      UTILISATEUR
joueur2@example.test Joueur123Pass      UTILISATEUR
```

Ces comptes ne sont jamais envoyés à des vrais serveurs d'email et permettent de tester librement.

## Accessibilité

Les formulaires d'authentification respectent les normes **WCAG 2.2 AA** :

- ✅ **Clavier** : Tabulation fonctionnelle, focus visible, Enter pour soumettre
- ✅ **Lecteur d'écran** : Labels associés aux champs, messages d'erreur liés au champ
- ✅ **Contrastes** : Au moins 4,5:1 pour le texte
- ✅ **Erreurs** : Messages explicites avec suggestions de correction

**Exemple de message d'erreur accessible :**

```
Champ email
Libellé: "Adresse e-mail"
Erreur: "Email invalide. Avez-vous voulu dire : user@example.com ?"
Rôle ARIA: alert
```

## Configuration

Variables d'environnement requises (`.env`) :

```bash
# Secret JWT pour signer les tokens
JWT_SECRET=your-random-secret-key-here

# Port de l'API
PORT=3000

# Base de données
DATABASE_URL=postgresql://epickem:epickem@localhost:5432/epickem
```

En production :

- `JWT_SECRET` doit être une chaîne aléatoire longue et sécurisée
- Générer avec : `node -e "console.log(crypto.randomBytes(32).toString('hex'))"`
- Stocker dans les secrets GitHub

## Tests

Les tests d'intégration couvrent :

- ✅ Enregistrement d'un utilisateur
- ✅ Rejet des doublons (email/pseudo)
- ✅ Validation du format email
- ✅ Validation de la force du password
- ✅ Connexion avec identifiants valides
- ✅ Rejet des identifiants invalides
- ✅ Limitation des tentatives (rate limiting)
- ✅ Logout et invalidation du token

**Exécuter les tests :**

```bash
pnpm -F @epickem/api test
```

## Architecture

```
Client (Web/Mobile)
    ↓ POST /auth/register
API (NestJS)
    ↓
AuthController
    ↓
AuthService
    ├─ register() : Hash password + Créer utilisateur
    ├─ login() : Vérifier credentials + Générer JWT
    ├─ logout() : Message (stateless)
    └─ validateToken() : Vérifier JWT
    ↓
Prisma ORM
    ↓
PostgreSQL (Utilisateur table)
```

## Routes protégées

Les routes nécessitant l'authentification utilisent le `JwtAuthGuard` :

```typescript
@UseGuards(JwtAuthGuard)
@Post('protected-endpoint')
async protectedEndpoint(@Request() req: any) {
  // req.user contient les données du JWT
  return { user: req.user };
}
```

Exemple d'utilisation côté client :

```javascript
// Après login
const token = loginResponse.accessToken;

// Inclure le token dans les requêtes futures
fetch("/api/protected-endpoint", {
  headers: {
    Authorization: `Bearer ${token}`,
  },
});
```

## Références

- **ADR-001** : Stack technique (NestJS, PostgreSQL, JWT)
- **ADR-003** : Données source de vérité
- **CONTRIBUTING.md** : Flux de développement
- **docs/accessibilité/README.md** : Normes WCAG 2.2 AA
