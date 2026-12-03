# Moteur : FFA (chacun pour soi)

Note technique de #26. Elle décrit le format FFA : des lobbies de plusieurs participants qui jouent plusieurs manches, avec un classement cumulé par points de placement. C'est le format des battle royales et des jeux de course, par exemple. Elle complète [Moteur : seeding et départage](moteur-seeding-departage.md).

- Code : [`packages/engine/src/ffa.ts`](../../packages/engine/src/ffa.ts).
- Tests : [`ffa.test.ts`](../../packages/engine/src/ffa.test.ts).

## En bref

- **Deux fonctions.** `generateFfa` répartit les participants seedés en lobbies, une fois, à la création de l'étape. `rankFfa` classe chaque lobby, et l'ensemble des participants, à partir des résultats des manches.
- **Les résultats sont la source de vérité** ([ADR-003](../adr/003-resultats-source-de-verite.md)) : le classement est toujours recalculé.
- **Fonctions pures.** Pas d'accès à la base, pas d'exception : une entrée invalide donne une erreur nommée dans un `Result`.
- **Un classement propre au FFA.** Le départage de #27 compare des matchs à deux (confrontation directe, différence de manches). Le FFA a ses propres critères, fondés sur les places obtenues.

## Lobbies

`generateFfa(participants, { lobbySize, games })` :

- crée ⌈N / K⌉ lobbies, K étant `lobbySize` (2 au moins) ;
- répartit les seeds en serpentin, comme les poules : avec 3 lobbies, L1 = 1, 6, 7… ; L2 = 2, 5, 8… ; L3 = 3, 4, 9…;
- garde des lobbies de même taille à un participant près, sans dépasser K : 101 participants en lobbies de 20 au plus donnent cinq lobbies de 17 et un de 16 ;
- fixe le nombre de manches que joue chaque lobby (`games`, 1 au moins).

| Champ du moteur      | Rôle                                                        | Dans le [modèle de données](modele-de-donnees-v1.md)   |
| -------------------- | ----------------------------------------------------------- | ------------------------------------------------------ |
| `lobby.id`           | Identifiant stable : `L2`                                   | Clé de correspondance, à garder côté API               |
| `lobby.index`        | Numéro du lobby                                             | `Match.ordre` (et `Match.tour` à 1)                    |
| `lobby.participants` | Participants du lobby, par seed ; leur position est le slot | `MatchParticipant.slot`                                |
| `stage.games`        | Nombre de manches par lobby                                 | Une `Manche` par manche jouée, `numero` de 1 à `games` |

| Erreur                    | Cause                                                 |
| ------------------------- | ----------------------------------------------------- |
| `INVALID_LOBBY_SIZE`      | Taille de lobby non entière ou inférieure à 2         |
| `INVALID_GAME_COUNT`      | Nombre de manches non entier ou inférieur à 1         |
| `NOT_ENOUGH_PARTICIPANTS` | Un lobby aurait moins de 2 participants               |
| `DUPLICATE_PARTICIPANT`   | Un participant apparaît deux fois                     |
| `INVALID_SEEDS`           | Les seeds ne sont pas exactement les entiers de 1 à N |

## Résultats d'une manche

`rankFfa(étape, résultats, options)` reçoit, pour chaque lobby, la liste de ses manches jouées, dans l'ordre. Une manche contient :

- `placements` : la place de chaque participant du lobby, de 1 à la taille du lobby. Des ex aequo partagent une place et la suivante est sautée : 1, 2, 2, 4 (`MancheResultat.placement`) ;
- `bonus`, facultatif : des points en plus de ceux du placement, par exemple 1 par élimination (`MancheResultat.score`).

## Classement

| Option            | Rôle                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `placementPoints` | Points selon la place : `[10, 6, 4, 2]` donne 10 au 1er, 6 au 2e… ; au-delà de la liste, 0 |
| `tiebreakers`     | Critères de départage, dans l'ordre. Par défaut `WINS`, `COUNTBACK`, `LAST_GAME`           |

Les points d'un participant sont la somme, sur ses manches, des points de placement et des bonus. Ils correspondent à `MatchParticipant.score`, et le rang dans le lobby à `MatchParticipant.placement`.

### Critères de départage

| Critère     | Passe devant                                                  |
| ----------- | ------------------------------------------------------------- |
| `WINS`      | Le plus de manches gagnées (1re place)                        |
| `COUNTBACK` | Le plus de 1res places, puis de 2es places, et ainsi de suite |
| `LAST_GAME` | La meilleure place à la dernière manche jouée par les deux    |
| `BONUS`     | Le plus de points bonus                                       |
| `SEED`      | Le meilleur seed                                              |

Les critères sont appliqués dans l'ordre, jusqu'à ce que l'un sépare les participants. Ceux qu'aucun critère ne sépare partagent le même rang, et le suivant est sauté (1, 2, 2, 4), comme dans #27. Les critères du FFA portent tous sur les résultats propres de chaque participant : contrairement à la confrontation directe, il n'y a pas besoin de recalculer un mini-classement entre ex aequo.

### Ce que renvoie le classement

- `lobbies` : le classement de chaque lobby, avec le nombre de manches jouées et `completed` ;
- `overall` : tous les participants classés ensemble avec les mêmes critères. Il a du sens quand les lobbies jouent le même nombre de manches dans des conditions comparables ; sinon, il vaut mieux qualifier par lobby (#28) ;
- `completed` : vrai quand tous les lobbies ont joué toutes leurs manches.

Chaque ligne donne `rank`, `points`, `bonus`, `placements` (les places, manche par manche), `wins` et `lobby`.

| Erreur                | Cause                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------- |
| `UNKNOWN_MATCH`       | Des résultats visent un lobby absent de l'étape                                                |
| `TOO_MANY_GAMES`      | Plus de manches que prévu dans un lobby                                                        |
| `RESULT_MISMATCH`     | Une manche ne classe pas exactement les participants du lobby, ou donne un bonus à un autre    |
| `INVALID_PLACEMENT`   | Place non entière, hors de 1 à la taille du lobby, ou incohérente (1, 1, 2 au lieu de 1, 1, 3) |
| `INVALID_NUMBER`      | Points de placement ou bonus qui ne sont pas des nombres finis                                 |
| `DUPLICATE_CRITERION` | Un critère de départage apparaît deux fois                                                     |

Une erreur sur un résultat porte le lobby (`matchId`) et le numéro de la manche (`game`).

## Limites connues

- **Un seul tour de lobbies.** Les lobbies restent les mêmes pendant toute l'étape. Un format où les lobbies sont redistribués entre les manches (selon le classement) se construit avec plusieurs étapes et les qualifications de #28.
- **Tous les participants d'un lobby sont classés à chaque manche.** Un participant absent ou déconnecté reçoit une place de l'administrateur (en général la dernière) : le moteur n'a pas de statut « non classé ».
- **Bonus génériques.** Le moteur additionne les bonus tels quels. Un barème d'éliminations (par exemple 1 point par élimination, plafonné) est calculé avant, côté API, à partir des statistiques de la manche.
