# Pronostics match par match (Issue #42)

## Vue d'ensemble

Un **pronostic** est la prédiction d'un utilisateur sur un match : le vainqueur et, en option, le score exact en manches. Il y en a un seul par utilisateur et par match, modifiable tant que le match n'a pas commencé.

Le mode de pronostic (`MATCH`, `ARBRE` ou `LES_DEUX`) se règle sur le tournoi, et chaque étape peut le surcharger ([`modePronostic`](etapes.md)). Cette API sert les modes `MATCH` et `LES_DEUX` ; l'arbre complet arrive avec #43.

## Routes

| Route                                        | Rôle            | Effet                                |
| -------------------------------------------- | --------------- | ------------------------------------ |
| `GET /pronostics`                            | public          | Liste paginée                        |
| `GET /pronostics/:id`                        | public          | Un pronostic                         |
| `GET /pronostics/match/:matchId`             | public          | Pronostics d'un match, paginés       |
| `GET /pronostics/utilisateur/:utilisateurId` | public          | Pronostics d'un utilisateur, paginés |
| `POST /pronostics`                           | connecté        | Crée **son** pronostic (`201`)       |
| `PATCH /pronostics/:id`                      | auteur, `ADMIN` | Modifie un pronostic                 |
| `POST /pronostics/:id/lock`                  | `ADMIN`         | Verrouille un pronostic              |
| `POST /pronostics/:id/cancel`                | `ADMIN`         | Annule un pronostic                  |
| `DELETE /pronostics/:id`                     | `ADMIN`         | Supprime un pronostic (`204`)        |

Pagination : `skip` (0 par défaut) et `take` (20 par défaut, 100 au plus).

**Qui voit quoi.** Avant le début d'un match, chacun ne voit que ses propres pronostics, sinon il suffirait de recopier ceux des autres. Ensuite, ils sont tous visibles. Un match d'un tournoi sur invitation répond `404` à un non-admin, comme le tournoi. L'admin voit tout.

## Création

```json
{
  "matchId": "cuid…",
  "gagnantPredictionId": "cuid-participant-a",
  "score": { "cuid-participant-a": 2, "cuid-participant-b": 1 }
}
```

- L'auteur est toujours celui du jeton : un `utilisateurId` dans le corps est refusé (`400`).
- `gagnantPredictionId` : ID du `MatchParticipant` prédit vainqueur, ou `null` pour un match nul (poules et ronde suisse seulement).
- `score`, facultatif : manches **gagnées par chacun** des deux participants, par ID de `MatchParticipant`. Il doit être possible dans le BO du match et cohérent avec le vainqueur : 2-0 ou 2-1 en BO3, 3-0, 3-1 ou 3-2 en BO5. En poules et en ronde suisse, des manches nulles sont possibles : 1-0 est accepté en BO3.

La réponse contient `participants`, une ligne par slot : `inscriptionId`, `score` (manches gagnées, ou `null`) et `placement` (1 vainqueur, 2 perdant, `null` pour un nul). C'est la forme que lit le [barème](../technique/moteur-bareme-pronostics.md).

| Réponse | Cas                                                                                |
| ------- | ---------------------------------------------------------------------------------- |
| `400`   | Vainqueur étranger au match, score impossible dans ce BO ou contraire au vainqueur |
| `404`   | Match inconnu, ou d'un tournoi sur invitation                                      |
| `409`   | Match commencé ou clos (voir ci-dessous), ou pronostic déjà existant               |
| `409`   | Mode `ARBRE`, lobby FFA, ou participants du match pas encore connus                |

## Fenêtre de pronostic

Un match accepte des pronostics tant que son statut est `SCHEDULED` **et** que `commenceAt` n'est pas passé, à l'horloge du serveur. Un match **sans horaire** reste ouvert jusqu'à ce qu'il passe `LIVE` : le lancement d'une étape ne fixe pas encore d'horaire (la planification est l'objet de #35), et exiger une date fermerait tous les matchs.

Le passage automatique des pronostics en `LOCKED` au début du match est l'objet de #44. D'ici là, un pronostic encore `SUBMITTED` est quand même refusé en modification dès que le match a commencé.

## Modification

`PATCH` prend `gagnantPredictionId` et `score`, au moins un des deux. Un champ absent garde sa valeur, et `"score": null` retire le score. Le résultat est vérifié en entier : changer de vainqueur sans changer un score qui le contredit répond `400`.

Réponses : `403` si le pronostic est à quelqu'un d'autre, `409` s'il n'est plus `SUBMITTED` ou si le match a commencé.

## Statuts

| Statut      | Sens                    | Modifiable                    | Annulable (admin)                              | Supprimable (admin) |
| ----------- | ----------------------- | ----------------------------- | ---------------------------------------------- | ------------------- |
| `SUBMITTED` | Soumis                  | Tant que le match est à venir | Oui                                            | Oui                 |
| `LOCKED`    | Verrouillé              | Non                           | Si le match est annulé, forfait ou disqualifié | Non                 |
| `SCORED`    | Évalué, points calculés | Non                           | Non                                            | Non                 |
| `CANCELED`  | Annulé                  | Non                           | Non                                            | Oui                 |

## Points et classement

Le calcul est décrit dans le [barème des pronostics](../technique/moteur-bareme-pronostics.md). Son déclenchement par les résultats reste à brancher, et le classement des pronostiqueurs est l'objet de #47.
