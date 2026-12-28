# Pronostics match par match (Issue #42)

## Vue d'ensemble

Un **pronostic** est la prédiction d'un utilisateur sur le résultat d'un match. L'utilisateur peut prédire le vainqueur et, en option, le score exact en manches. Le pronostic peut être modifié tant qu'il n'est pas verrouillé.

Le mode de pronostic (match par match, arbre complet, ou les deux) est configuré au niveau du tournoi dans le champ `modePronostic` : il détermine quels pronostics peuvent être soumis. Seul les modes `MATCH` et `LES_DEUX` permettent les pronostics match par match.

Les routes de lecture des pronostics sont publiques. La création et la modification sont réservées aux utilisateurs authentifiés. L'administration (verrouillage, annulation) est réservée aux administrateurs.

## Routes

| Route                                        | Rôle        | Effet                                               |
| -------------------------------------------- | ----------- | --------------------------------------------------- |
| `GET /pronostics`                            | public      | Liste paginée (`skip`, `take` ≤ 100, 20 par défaut) |
| `GET /pronostics/:id`                        | public      | Un pronostic par son ID                             |
| `GET /pronostics/match/:matchId`             | public      | Tous les pronostics sur un match spécifique         |
| `GET /pronostics/utilisateur/:utilisateurId` | public      | Tous les pronostics d'un utilisateur                |
| `POST /pronostics`                           | authentifié | Crée un pronostic (`201`)                           |
| `PATCH /pronostics/:id`                      | authentifié | Modifie un pronostic                                |
| `POST /pronostics/:id/lock`                  | `ADMIN`     | Verrouille un pronostic (`200`)                     |
| `POST /pronostics/:id/cancel`                | `ADMIN`     | Annule un pronostic (`200`)                         |
| `DELETE /pronostics/:id`                     | `ADMIN`     | Supprime un pronostic (`204`)                       |

## Création

```json
{
  "utilisateurId": "cuid…",
  "matchId": "cuid…",
  "gagnantPredictionId": "cuid…",
  "scorePredictionId": {
    "manche1": 2,
    "manche2": 1
  }
}
```

- `utilisateurId` : ID de l'utilisateur qui fait le pronostic.
- `matchId` : ID du match sur lequel porte le pronostic.
- `gagnantPredictionId` : (optionnel) ID du `MatchParticipant` prédit comme vainqueur. Référence une inscription ou une équipe selon le format du match.
- `scorePredictionId` : (optionnel) Score prédit en manches. Chaque champ `mancheN` est le nombre de manches remportées par le vainqueur à la manche N.

**Création refusée (`409`)** si :

- Le match est terminé, forfait, disqualifié ou annulé.
- Un pronostic existe déjà pour cet utilisateur sur ce match.
- Le mode de pronostic du tournoi est `ARBRE` (seul `MATCH` ou `LES_DEUX` permettent les pronostics match par match).

Le pronostic est créé avec un statut `SUBMITTED`.

## Modification

```json
{
  "gagnantPredictionId": "cuid…",
  "scorePredictionId": {
    "manche1": 2,
    "manche2": 1
  }
}
```

**Modification refusée (`409`)** si :

- Le pronostic a un statut `LOCKED`, `SCORED` ou `CANCELED`.
- Le match est terminé, forfait, disqualifié ou annulé.

## Statuts

| Statut      | Sens                                         | Modifiable ? |
| ----------- | -------------------------------------------- | ------------ |
| `SUBMITTED` | Le pronostic vient d'être soumis             | Oui          |
| `LOCKED`    | Le pronostic est verrouillé                  | Non          |
| `SCORED`    | Le résultat est entré et les points calculés | Non          |
| `CANCELED`  | Le pronostic a été annulé                    | Non          |

## Verrouillage

Une route `POST /pronostics/:id/lock` passe un pronostic `SUBMITTED` en `LOCKED`. C'est généralement appelé par l'administrateur ou de manière automatique lors du démarrage du match.

## Annulation

Une route `POST /pronostics/:id/cancel` passe un pronostic de n'importe quel statut en `CANCELED`. Utilisée en cas de forfait, disqualification ou annulation du match.

## Données de démonstration

Le seed n'est pas encore implémenté pour les pronostics : ils seront créés par les utilisateurs dans le contexte d'un tournoi en cours.

## Points et classement

Le calcul des points est décrit dans le [moteur : barème des pronostics](../technique/moteur-bareme-pronostics.md). Il est déclenché par un événement de domaine quand un résultat de match est enregistré. Le classement des pronostiqueurs est calculé en cascade (#47).
