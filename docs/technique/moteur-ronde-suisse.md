# Moteur : ronde suisse

Note technique de #25. Elle décrit l'appariement d'une ronde suisse, ronde par ronde, et son classement. Elle s'appuie sur le seeding et le départage décrits dans [Moteur : seeding et départage](moteur-seeding-departage.md).

- Code : [`packages/engine/src/swiss.ts`](../../packages/engine/src/swiss.ts).
- Tests : [`swiss.test.ts`](../../packages/engine/src/swiss.test.ts), dont des tests de propriétés avec [fast-check](https://fast-check.dev/).

## En bref

- **Une ronde à la fois.** Contrairement à un tableau ou à des poules, le calendrier n'est pas connu d'avance : la ronde r dépend des résultats des rondes précédentes. `pairSwissRound` génère la ronde suivante une fois les résultats saisis ; l'API la stocke, et elle ne change plus.
- **Le classement est recalculé** depuis les résultats ([ADR-003](../adr/003-resultats-source-de-verite.md)) par `rankSwiss`. Une ronde déjà générée n'est pas refaite si un résultat antérieur est corrigé, comme dans tout système suisse ; le classement, lui, suit la correction.
- **Fonctions pures.** Pas d'accès à la base, pas d'exception : une entrée invalide donne une erreur nommée dans un `Result`.

Les deux fonctions prennent la même entrée :

| Champ          | Rôle                                                              |
| -------------- | ----------------------------------------------------------------- |
| `participants` | Participants seedés (voir `seedParticipants`), de 1 à N           |
| `rounds`       | Rondes déjà générées, dans l'ordre                                |
| `results`      | Résultats saisis, par `id` de match (`R2-M3` : ronde 2, 3e table) |
| `options`      | `rounds?`, `scoring`, `byePoints?`, `tiebreakers` (voir plus bas) |

## Nombre de rondes

Par défaut, ⌈log2 N⌉ rondes : assez pour qu'il ne reste en général qu'un seul invaincu (3 rondes pour 8 participants, 6 pour 33). L'option `rounds` le change, entre 1 et le maximum sans rematch : N - 1 si N est pair, N s'il est impair.

## Appariement

`pairSwissRound(entrée)` renvoie la ronde suivante : ses matchs et son exempt éventuel.

1. **Ordre de départ** : le classement actuel (points, puis critères de départage, puis seed). Avant la 1re ronde, c'est l'ordre des seeds.
2. **Exempt** (nombre impair) : le moins bien classé qui n'a pas encore été exempt. Personne n'est exempt deux fois.
3. **Appariement** : le mieux classé encore libre affronte en priorité un participant de son groupe de score, à la moitié du groupe, comme dans le système hollandais. Au 1er tour sur 8 : 1-5, 2-6, 3-7, 4-8. À défaut, il prend la suite du groupe vers le bas, puis vers le haut, puis les groupes de score suivants.
4. **Sans rematch** : un choix qui mène à un rematch, ou qui empêche d'apparier les participants restants, est abandonné, et le moteur essaie le suivant (recherche avec retour arrière). Si l'exempt choisi bloque la ronde, le moteur essaie l'exempt suivant.

Le premier nommé d'un match (slot 0) est le mieux classé avant la ronde. Les matchs sont rangés de la 1re table (les mieux classés) à la dernière.

| Champ du moteur      | Rôle                                            | Dans le [modèle de données](modele-de-donnees-v1.md) |
| -------------------- | ----------------------------------------------- | ---------------------------------------------------- |
| `match.id`           | Identifiant stable : `R2-M3`                    | Clé de correspondance, à garder côté API             |
| `match.round`        | Ronde                                           | `Match.tour`                                         |
| `match.order`        | Position dans l'étape, toutes rondes confondues | `Match.ordre`                                        |
| `match.participants` | Mieux classé (slot 0), adversaire (slot 1)      | `MatchParticipant.slot`                              |
| `round.bye`          | Participant exempt de la ronde                  | Pas de match : à ranger avec la ronde, voir limites  |

### Quand l'appariement est impossible

Chaque ronde est appariée sans regarder les suivantes. Les choix d'une ronde peuvent donc rendre une ronde plus tardive impossible à apparier sans rematch : par exemple, 5 participants sur 4 rondes. Le moteur renvoie alors `NO_VALID_PAIRING` plutôt qu'un rematch.

- **Avec le nombre de rondes par défaut, cela n'arrive pas.** Pour un nombre pair de participants, et pour un nombre impair à partir de 7, c'est garanti : avant chaque ronde, chacun a encore au moins la moitié des autres comme adversaires possibles, et un appariement complet existe alors toujours (théorème de Dirac). Pour 3 et 5 participants, les tests de propriétés le vérifient sur des centaines de tournois tirés au hasard.
- **Au-delà, c'est possible**, en particulier près du maximum de rondes. C'est une limite connue des rondes suisses appariées ronde par ronde.
- La recherche est bornée (200 000 essais) : au-delà, la ronde est refusée avec la même erreur, plutôt que de bloquer le serveur.

## Classement

`rankSwiss(entrée)` calcule le classement à partir des rondes générées et des résultats saisis.

| Résultat  | Contenu                                     | Effet                                            |
| --------- | ------------------------------------------- | ------------------------------------------------ |
| `PLAYED`  | Manches gagnées par chacun des deux joueurs | Plus de manches : victoire ; autant : match nul  |
| `FORFEIT` | Le participant qui déclare forfait          | Compté comme une défaite 0-1 en manches pour lui |

1. Points selon le barème (`scoring`), plus `byePoints` par exempt (par défaut, les points d'une victoire).
2. `rankParticipants` (#27) classe avec les critères choisis. **`BUCHHOLZ`** (somme des points des adversaires rencontrés) est l'usage en ronde suisse ; les exempts ne comptent pas comme des adversaires.
3. Chaque ligne ajoute `played`, `wins`, `draws`, `losses`, `byes` et `opponents` au classement de #27.

L'état indique aussi `totalRounds`, `roundsCompleted` (rondes dont tous les matchs ont un résultat) et `completed` (toutes les rondes prévues sont générées et jouées).

## Erreurs

| Erreur                    | Cause                                                                          |
| ------------------------- | ------------------------------------------------------------------------------ |
| `NOT_ENOUGH_PARTICIPANTS` | Moins de 2 participants                                                        |
| `DUPLICATE_PARTICIPANT`   | Un participant apparaît deux fois                                              |
| `INVALID_SEEDS`           | Les seeds ne sont pas exactement les entiers de 1 à N                          |
| `INVALID_ROUND_COUNT`     | Nombre de rondes non entier, inférieur à 1, ou supérieur au maximum            |
| `INVALID_ROUNDS`          | Rondes mal numérotées, participant inconnu ou présent deux fois dans une ronde |
| `UNKNOWN_MATCH`           | Un résultat vise un `id` absent des rondes générées                            |
| `RESULT_MISMATCH`         | Les participants du résultat ne sont pas ceux du match                         |
| `INVALID_RESULT`          | Manches négatives ou non entières                                              |
| `ROUND_NOT_COMPLETE`      | Il manque un résultat de la ronde précédente (l'erreur porte son `id`)         |
| `SWISS_COMPLETE`          | Toutes les rondes prévues sont déjà générées                                   |
| `NO_VALID_PAIRING`        | Aucun appariement sans rematch ni second exempt (voir plus haut)               |
| Erreurs de #27            | Barème ou critères invalides (`DUPLICATE_CRITERION`, `INVALID_NUMBER`…)        |

## Tests de propriétés

fast-check génère des tournois de 2 à 128 participants, avec des résultats tirés au hasard (victoires, nuls, forfaits), et vérifie :

- à chaque ronde, chacun est placé une seule fois, dans un match ou comme exempt ;
- jamais de rematch, jamais de second exempt, un exempt par ronde si et seulement si N est impair ;
- le nombre de rondes par défaut est toujours apparié ; au-delà, seul `NO_VALID_PAIRING` peut interrompre le tournoi ;
- le Buchholz est bien la somme des points des adversaires ;
- l'appariement est reproductible : les mêmes résultats donnent les mêmes rondes ;
- la 1re table oppose toujours un des leaders.

## Limites connues

- **Exempt en base.** Tranché avec #29 : l'exempt d'une ronde est un `Match` terminé à **un seul participant** (voir « Lancer une étape » dans [`docs/api/`](../api/)). Pour redonner les rondes au moteur, un match à un seul participant est un exempt.
- **Pas d'équilibrage des côtés.** Le slot 0 revient au mieux classé, sans alterner domicile et extérieur (ou les couleurs) d'une ronde à l'autre.
- **Pas de format « qualifié ou éliminé ».** Les rondes suisses à la Major (qualifié à 3 victoires, éliminé à 3 défaites) ne sont pas couvertes : elles demandent d'arrêter certains participants en cours de route.
- **Forfait à 0-1**, comme pour les poules.
