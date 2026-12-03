# Moteur : poules

Note technique de #24. Elle décrit la phase de poules (round robin) : la répartition des participants en poules, le calendrier de chaque poule et son classement. Elle s'appuie sur le seeding et le départage décrits dans [Moteur : seeding et départage](moteur-seeding-departage.md).

- Code : [`packages/engine/src/group-stage.ts`](../../packages/engine/src/group-stage.ts).
- Tests : [`group-stage.test.ts`](../../packages/engine/src/group-stage.test.ts).

## En bref

- **Deux fonctions.** `generateGroupStage` répartit les participants seedés et produit le calendrier, une fois, à la création de l'étape. `rankGroups` classe chaque poule à partir des résultats, à chaque lecture ou à chaque résultat saisi.
- **Les résultats sont la source de vérité** ([ADR-003](../adr/003-resultats-source-de-verite.md)) : le classement n'est jamais modifié à la main, il est recalculé.
- **Fonctions pures.** Pas d'accès à la base, pas d'exception : une entrée invalide donne une erreur nommée dans un `Result`.

## Répartition en serpentin

`snakeGroups(participants, nombreDePoules)` place les seeds de gauche à droite sur la première ligne, de droite à gauche sur la suivante, et ainsi de suite. Avec 9 participants et 3 poules :

| Poule A | Poule B | Poule C |
| :-----: | :-----: | :-----: |
|    1    |    2    |    3    |
|    6    |    5    |    4    |
|    7    |    8    |    9    |

Chaque poule reçoit ainsi un mélange équilibré de bons et de moins bons seeds. Les poules ont la même taille à un participant près ; quand la division ne tombe pas juste, ce sont les poules atteintes en dernier par le serpentin qui ont un participant de plus. Chaque participant garde son seed de l'étape, utilisé par le critère de départage `SEED`.

## Calendrier de Berger

`bergerRounds(n)` donne la table de Berger pour une poule de `n` participants, numérotés par seed dans la poule.

- **Journées** : `n - 1` si `n` est pair, `n` s'il est impair. Chaque participant joue une fois par journée et rencontre chaque adversaire une fois.
- **Exempt** : avec un nombre impair, un participant fictif complète la poule ; son adversaire de la journée est exempt. Chacun est exempt exactement une fois.
- **Domicile et extérieur** : alternés par la table, équilibrés à un match près. Le premier nommé (slot 0) est à domicile.

Table pour 6 participants :

| Journée | Matchs          |
| ------- | --------------- |
| 1       | 1-6 · 2-5 · 3-4 |
| 2       | 6-4 · 5-3 · 1-2 |
| 3       | 2-6 · 3-1 · 4-5 |
| 4       | 6-5 · 1-4 · 2-3 |
| 5       | 3-6 · 4-2 · 5-1 |

Avec `legs: 2` (aller-retour), les journées sont rejouées à la suite, domicile et extérieur inversés.

## Ce que contient l'étape générée

| Champ du moteur      | Rôle                                                              | Dans le [modèle de données](modele-de-donnees-v1.md) |
| -------------------- | ----------------------------------------------------------------- | ---------------------------------------------------- |
| `match.id`           | Identifiant stable : `G2-R3-M1` (poule 2, journée 3, 1er match)   | Clé de correspondance, à garder côté API             |
| `match.group`        | Numéro de poule, de 1 au nombre de poules                         | Pas de colonne : voir les limites                    |
| `match.round`        | Journée                                                           | `Match.tour`                                         |
| `match.order`        | Position dans l'étape : journée par journée, puis poule par poule | `Match.ordre`                                        |
| `match.participants` | Domicile (slot 0), extérieur (slot 1)                             | `MatchParticipant.slot`                              |
| `group.byes`         | Participant exempt à chaque journée, pour une poule impaire       | Pas de match : rien à créer                          |

Des poules de tailles différentes n'ont pas le même nombre de journées. `stage.rounds` est celui de la plus grande poule.

| Erreur                    | Cause                                                 |
| ------------------------- | ----------------------------------------------------- |
| `INVALID_GROUP_COUNT`     | Nombre de poules non entier ou inférieur à 1          |
| `NOT_ENOUGH_PARTICIPANTS` | Moins de 2 participants par poule                     |
| `DUPLICATE_PARTICIPANT`   | Un participant apparaît deux fois                     |
| `INVALID_SEEDS`           | Les seeds ne sont pas exactement les entiers de 1 à N |

## Classement

`rankGroups(étape, résultats, { scoring, tiebreakers })` classe chaque poule séparément.

| Résultat  | Contenu                                     | Effet                                            |
| --------- | ------------------------------------------- | ------------------------------------------------ |
| `PLAYED`  | Manches gagnées par chacun des deux joueurs | Plus de manches : victoire ; autant : match nul  |
| `FORFEIT` | Le participant qui déclare forfait          | Compté comme une défaite 0-1 en manches pour lui |

1. Les points de chaque participant sont calculés avec le barème (`scoring` : victoire, nul, défaite).
2. `rankParticipants` (#27) classe la poule avec les critères de départage choisis, parmi les seuls matchs de la poule. Les seeds de l'étape servent au critère `SEED`.
3. Chaque ligne ajoute `played`, `wins`, `draws` et `losses` au classement de #27 (rang, points, valeurs des critères).

Une poule est `completed` quand tous ses matchs ont un résultat. Un match sans résultat ne compte pas : le classement est provisoire jusque-là.

| Erreur            | Cause                                                                   |
| ----------------- | ----------------------------------------------------------------------- |
| `UNKNOWN_MATCH`   | Un résultat vise un `id` absent du calendrier                           |
| `RESULT_MISMATCH` | Les participants du résultat ne sont pas ceux du match                  |
| `INVALID_RESULT`  | Manches négatives ou non entières                                       |
| Erreurs de #27    | Barème ou critères invalides (`DUPLICATE_CRITERION`, `INVALID_NUMBER`…) |

## Limites connues

- **Pas de numéro de poule dans `Match`.** Le modèle de données v1 n'a pas de colonne pour la poule. L'API (#21) peut ranger la répartition dans `Etape.config` et le rang dans la poule dans `ClassementEtape.details`, ou ajouter une colonne `Match.poule` : à décider avec #21.
- **Forfait à 0-1.** Un forfait vaut une manche d'écart dans la différence de manches. Un score de forfait configurable (par exemple 0-2 en BO3) pourra s'ajouter si un tournoi le demande.
- **Classement entre poules.** Comparer les 3es de chaque poule, ou qualifier les meilleurs de chaque poule pour l'étape suivante, relève des qualifications entre étapes (#28).
