# Moteur : qualifications entre étapes

Note technique de #28. Elle décrit le passage d'une étape à la suivante : qui se qualifie à partir du classement final, et avec quel seed. Elle relie les formats du moteur entre eux : [poules](moteur-poules.md), [ronde suisse](moteur-ronde-suisse.md), [FFA](moteur-ffa.md), [élimination simple](moteur-elimination-simple.md) et [double élimination](moteur-double-elimination.md).

- Code : [`packages/engine/src/qualification.ts`](../../packages/engine/src/qualification.ts).
- Tests : [`qualification.test.ts`](../../packages/engine/src/qualification.test.ts), dont deux enchaînements complets d'étapes.

## En bref

- **Une fonction**, `qualify(groupes, options)`. Elle prend le classement final d'une étape et renvoie les qualifiés seedés, prêts pour le générateur de l'étape suivante, plus la liste des éliminés.
- **Pure** : pas d'accès à la base, pas d'exception, des erreurs nommées dans un `Result`.
- **Indépendante du format.** Elle ne connaît que des groupes classés : chaque format sait en produire.

## Entrée : des groupes classés

Un groupe a un numéro et un classement ; chaque ligne donne le participant, son rang (ex aequo partagés, `null` si l'étape n'est pas finie) et, si le format en donne, ses points.

| Étape précédente             | Ce qu'on passe à `qualify`                                  |
| ---------------------------- | ----------------------------------------------------------- |
| Poules                       | Le résultat de `rankGroups`, tel quel : un groupe par poule |
| Ronde suisse                 | `asSingleGroup(rankSwiss(…).standings)`                     |
| Élimination simple ou double | `asSingleGroup(state.placements)`                           |
| FFA, par lobby               | `fromFfaLobbies(rankFfa(…).lobbies)`                        |
| FFA, global                  | `asSingleGroup(rankFfa(…).overall)`                         |

## Sélection : les K premiers de chaque groupe

`perGroup` fixe le nombre de qualifiés par groupe. Dans chaque groupe, les participants sont pris par rang ; à rang égal, dans l'ordre du classement fourni. Le reste va dans `eliminated`.

**Ex aequo à la limite.** Si le dernier qualifié et le premier non qualifié ont le même rang (un 2e et un 3e à égalité pour deux places), la qualification est refusée par défaut (`TIE_AT_CUTOFF`) : c'est à l'organisateur de trancher, par exemple avec un match d'appui ou un critère de départage de plus. Avec `tiesAtCutoff: "ORDER"`, l'ordre du classement décide ; dans les formats du moteur, les ex aequo complets y sont déjà rangés par seed.

## Seeding pour l'étape suivante

### `BY_RANK` (par défaut) : le seeding issu du classement

Tous les 1ers de groupe d'abord, puis tous les 2es, et ainsi de suite. Entre participants de même rang, le plus de points passe devant si chaque groupe donne des points, puis le groupe au plus petit numéro. Avec un seul groupe (ronde suisse, élimination), les seeds suivent simplement le classement.

### `CROSS` : le placement croisé

Pour un tableau à élimination avec 2 qualifiés par groupe :

- les 1ers prennent les seeds 1 à G, dans l'ordre des groupes ;
- le 2e d'un groupe prend le seed qui, au premier tour, affronte le 1er du groupe partenaire (A avec B, C avec D…).

Dans l'ordre standard du tableau (seed s contre seed 2G + 1 - s), on obtient pour 4 poules :

| Match du 1er tour | Seeds | Rencontre    |
| ----------------- | ----- | ------------ |
| 1                 | 1 - 8 | 1er A - 2e B |
| 2                 | 4 - 5 | 1er D - 2e C |
| 3                 | 2 - 7 | 1er B - 2e A |
| 4                 | 3 - 6 | 1er C - 2e D |

Personne ne retrouve au premier tour un adversaire de sa poule, et les deux qualifiés d'une même poule sont dans des moitiés opposées du tableau : ils ne peuvent se recroiser qu'en finale. Le placement croisé demande 2 qualifiés par groupe et un nombre de groupes puissance de 2 (1, 2, 4, 8…), pour un tableau sans exempt ; sinon, `CROSS_NOT_APPLICABLE`.

## Sortie

| Champ          | Contenu                                                                                |
| -------------- | -------------------------------------------------------------------------------------- |
| `participants` | Qualifiés seedés (`participantId`, `seed`), à passer au générateur de l'étape suivante |
| `qualified`    | Les mêmes, avec leur groupe et leur rang d'origine (pour l'affichage et l'historique)  |
| `eliminated`   | Les non-qualifiés, groupe par groupe, dans l'ordre du classement                       |

## Erreurs

| Erreur                    | Cause                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `NO_GROUPS`               | Aucun groupe                                                                             |
| `INVALID_QUALIFIER_COUNT` | `perGroup` non entier, inférieur à 1, ou plus grand que le plus petit groupe             |
| `NOT_ENOUGH_QUALIFIERS`   | Moins de 2 qualifiés au total                                                            |
| `DUPLICATE_PARTICIPANT`   | Un participant apparaît deux fois, ou deux groupes ont le même numéro                    |
| `RANKING_INCOMPLETE`      | Un groupe a des participants sans rang : l'étape n'est pas terminée (avec `group`)       |
| `TIE_AT_CUTOFF`           | Des ex aequo se partagent la dernière place qualificative (avec `group`)                 |
| `CROSS_NOT_APPLICABLE`    | Placement croisé sans 2 qualifiés par groupe ou sans un nombre de groupes puissance de 2 |

## Tests de bout en bout

- **Poules → double élimination** : 16 participants en 4 poules, les 2 premiers de chaque poule qualifiés en placement croisé, puis une double élimination jouée jusqu'au bout.
- **Ronde suisse → élimination simple** : 16 participants sur 4 rondes, les 8 premiers qualifiés avec le seeding issu du classement, puis le tableau généré (1er contre 8e au premier tour).

## Limites connues

- **Pas de « meilleurs 3es ».** Qualifier, en plus des K premiers, les meilleurs suivants toutes poules confondues (comme à l'Euro de football) n'est pas proposé. Les points de `QualificationStanding` le permettraient : à ajouter si un tournoi le demande.
- **Placement croisé limité** à 2 qualifiés par groupe et à 1, 2, 4 ou 8 groupes… Pour d'autres configurations, `BY_RANK` reste disponible, sans garantie d'éviter un adversaire de la même poule au premier tour.
- **Pas de stockage.** Le moteur ne sait pas quelle étape suit laquelle : l'API (#21) lit la configuration de l'étape (`Etape.config`), appelle `qualify`, puis crée les inscriptions et l'arbre de l'étape suivante.
