# Moteur : élimination simple

Note technique de #22. Elle décrit la génération d'un tableau à élimination simple, avec ses exempts et sa petite finale facultative, puis le calcul de son état à partir des résultats. Elle s'appuie sur le seeding décrit dans [Moteur : seeding et départage](moteur-seeding-departage.md).

- Code : [`packages/engine/src/single-elimination.ts`](../../packages/engine/src/single-elimination.ts), qui utilise `bracketSize` de [`bracket.ts`](../../packages/engine/src/bracket.ts).
- Tests : [`single-elimination.test.ts`](../../packages/engine/src/single-elimination.test.ts), avec N = 2, 3, 5, 8, 13, 16 et 33 participants.

## En bref

- **Deux fonctions.** `generateSingleElimination` construit l'arbre une fois, à la création de l'étape. `computeSingleEliminationState` calcule, à chaque lecture ou à chaque résultat saisi, qui joue quel match, qui est qualifié et le classement final.
- **Les résultats sont la source de vérité** ([ADR-003](../adr/003-resultats-source-de-verite.md)). L'arbre ne bouge plus après sa génération ; l'état est toujours recalculé depuis les résultats. Corriger un résultat se répercute donc tout seul sur la suite du tableau.
- **Fonctions pures.** Pas d'accès à la base, pas d'exception : une entrée invalide donne une erreur nommée dans un `Result`.

## Génération

`generateSingleElimination(participants, { thirdPlaceMatch? })` reçoit les participants déjà seedés (voir `seedParticipants`), de 1 à N.

1. **Taille du tableau** : la plus petite puissance de 2 supérieure ou égale à N (`bracketSize`). Les places restantes sont des exempts.
2. **Placement des seeds** : l'ordre standard, où le seed 1 et le seed 2 ne peuvent se croiser qu'en finale, les seeds 1 à 4 qu'en demi-finale, et ainsi de suite. Pour 8 places, de haut en bas : 1, 8, 4, 5, 2, 7, 3, 6 (`bracketSeedOrder`). Au premier tour, la somme des deux seeds d'un match vaut toujours la taille du tableau plus 1.
3. **Exempts** : un exempt prend la place d'un seed supérieur à N. Ils tombent donc sur les meilleurs seeds (avec 5 participants sur 8 places, les seeds 1, 2 et 3 sont exempts), et jamais deux exempts ne se retrouvent dans le même match.
4. **Petite finale** (facultative, 4 participants au moins) : elle oppose les perdants des demi-finales et se joue juste avant la finale.

Exemple avec 5 participants et une petite finale :

```mermaid
flowchart LR
  M1["R1-M1 : 1 contre exempt"] --> S1["R2-M1"]
  M2["R1-M2 : 4 contre 5"] --> S1
  M3["R1-M3 : 2 contre exempt"] --> S2["R2-M2"]
  M4["R1-M4 : 3 contre exempt"] --> S2
  S1 --> F["R3-M1 : finale"]
  S2 --> F
  S1 -. perdant .-> P["P3 : petite finale"]
  S2 -. perdant .-> P
```

### Ce que contient l'arbre

Chaque match correspond à une ligne `Match` du [modèle de données](modele-de-donnees-v1.md).

| Champ du moteur | Rôle                                                                                | Dans le modèle                                                               |
| --------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `id`            | Identifiant stable : `R2-M1` (tour 2, 1er match), `P3` (petite finale)              | Clé de correspondance, à garder côté API                                     |
| `round`         | Tour, de 1 à `rounds` ; la petite finale est au tour de la finale                   | `Match.tour`                                                                 |
| `order`         | Position dans l'étape, de 1 au nombre de matchs, dans l'ordre de jeu                | `Match.ordre`                                                                |
| `slots`         | Pour chaque slot : un seed, un exempt, le vainqueur ou le perdant d'un autre match  | `MatchParticipant.slot`, `inscriptionId` nul si vide                         |
| `winnerTo`      | Match et slot où part le vainqueur                                                  | `matchSuivantVainqueurId`, `slotSuivantVainqueur`                            |
| `loserTo`       | Pour les demi-finales avec petite finale : match et slot où part le perdant         | `matchSuivantPerdantId`, `slotSuivantPerdant`                                |
| `kind`          | `MATCH`, `FINAL` ou `THIRD_PLACE`                                                   | Déduit (`bracket` vaut `WINNER`)                                             |
| `bye`           | Match avec un exempt : il n'est pas joué, le seul participant est qualifié d'office | Pas de ligne `Match` : voir « Lancer une étape » dans [`docs/api/`](../api/) |

Le tableau compte `size - 1` matchs, plus la petite finale. Les matchs sont rangés par `order` : un match ne dépend que de matchs placés avant lui.

| Erreur                                | Cause                                                 |
| ------------------------------------- | ----------------------------------------------------- |
| `NOT_ENOUGH_PARTICIPANTS`             | Moins de 2 participants                               |
| `DUPLICATE_PARTICIPANT`               | Un participant apparaît deux fois                     |
| `INVALID_SEEDS`                       | Les seeds ne sont pas exactement les entiers de 1 à N |
| `THIRD_PLACE_NEEDS_FOUR_PARTICIPANTS` | Petite finale demandée avec moins de 4 participants   |

## Calcul de l'état

`computeSingleEliminationState(arbre, résultats)` reçoit les résultats indexés par `id` de match.

| Résultat  | Contenu                                     | Effet                                                   |
| --------- | ------------------------------------------- | ------------------------------------------------------- |
| `PLAYED`  | Manches gagnées par chacun des deux joueurs | Le vainqueur a strictement plus de manches ; pas de nul |
| `FORFEIT` | Le participant qui déclare forfait          | L'autre passe. Sert aussi pour une disqualification.    |

Les matchs sont parcourus dans l'ordre de jeu. Pour chacun, les slots sont résolus (seed, vainqueur ou perdant d'un match déjà calculé), puis le statut est déduit :

| Statut      | Signification                                               |
| ----------- | ----------------------------------------------------------- |
| `BYE`       | Exempt : le participant présent est qualifié d'office       |
| `WAITING`   | Au moins un des deux participants n'est pas encore connu    |
| `READY`     | Les deux participants sont connus, le match peut être joué  |
| `COMPLETED` | Le résultat est saisi : `winner` et `loser` sont renseignés |

L'état renvoie aussi `champion`, `completed` (finale jouée, et petite finale s'il y en a une) et `placements`.

### Places finales

Les éliminés d'un même tour partagent la même place : 1, 2, 3, 3, 5, 5, 5, 5, 9… Sur un tableau à `rounds` tours, un perdant du tour `r` termine à la place `2^(rounds - r) + 1`. Avec une petite finale, son vainqueur est 3e et son perdant 4e. Un participant encore en course a une place `null`. Les places sont triées par rang, puis par seed.

### Erreurs

| Erreur            | Cause                                                                          |
| ----------------- | ------------------------------------------------------------------------------ |
| `UNKNOWN_MATCH`   | Un résultat vise un `id` absent de l'arbre                                     |
| `BYE_MATCH`       | Un résultat vise un exempt                                                     |
| `MATCH_NOT_READY` | Un résultat vise un match dont les deux participants ne sont pas encore connus |
| `RESULT_MISMATCH` | Les participants du résultat ne sont pas ceux du match                         |
| `INVALID_RESULT`  | Manches négatives ou non entières, ou égalité                                  |

L'erreur porte l'`id` du match fautif. `RESULT_MISMATCH` et `MATCH_NOT_READY` arrivent typiquement après la correction d'un résultat en amont : le vainqueur a changé, et les résultats qui suivent sont à revoir. Le moteur ne les efface pas lui-même ; c'est à l'API de décider (refuser la correction, ou annuler les matchs aval).

## Limites connues

- **Statut des exempts en base.** Le moteur ne crée pas de résultat pour un exempt. Tranché avec #29 : un exempt n'a pas de ligne `Match`, son occupant est placé directement dans le match du tour suivant (voir « Lancer une étape » dans [`docs/api/`](../api/)).
- **Une seule petite finale.** Les places 5 à 8 et au-delà restent partagées ; il n'y a pas de matchs de classement supplémentaires.
- **Pas de reseeding.** Les tours suivants suivent l'arbre fixé à la génération, sans réordonner les qualifiés selon leur seed.
