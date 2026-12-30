# Moteur : double élimination

Note technique de #23. Elle décrit la double élimination : un winner bracket, un loser bracket qui recueille les perdants, puis une grande finale avec un reset facultatif. Un participant n'est éliminé qu'à sa deuxième défaite. Elle s'appuie sur [Moteur : élimination simple](moteur-elimination-simple.md), dont elle reprend l'arbre, les exempts et les résultats.

- Code : [`packages/engine/src/double-elimination.ts`](../../packages/engine/src/double-elimination.ts).
- Tests : [`double-elimination.test.ts`](../../packages/engine/src/double-elimination.test.ts).

## En bref

- **Deux fonctions**, comme pour l'élimination simple. `generateDoubleElimination` construit l'arbre une fois ; `computeDoubleEliminationState` calcule l'état à partir des résultats.
- **Les résultats sont la source de vérité** ([ADR-003](../adr/003-resultats-source-de-verite.md)) : corriger un résultat se répercute sur la suite des deux arbres.
- **Mêmes résultats et mêmes erreurs que l'élimination simple** (`PLAYED`, `FORFEIT`), plus une erreur propre au reset.

## Structure

Pour un tableau de S places (la puissance de 2 au-dessus de N), avec k = log2 S tours de winner bracket :

| Arbre          | Tours        | Matchs | Contenu                                                                                                        |
| -------------- | ------------ | ------ | -------------------------------------------------------------------------------------------------------------- |
| Winner bracket | 1 à k        | S - 1  | L'arbre de l'élimination simple, avec les mêmes seeds et les mêmes exempts                                     |
| Loser bracket  | 1 à 2(k - 1) | S - 2  | Tours impairs : les survivants du loser bracket entre eux. Tours pairs : contre les perdants du winner bracket |
| Grande finale  | 1, puis 2    | 1 ou 2 | Vainqueur du winner bracket contre vainqueur du loser bracket, puis le reset éventuel                          |

Le loser bracket, tour par tour :

- **Tour 1** : les perdants du 1er tour du winner bracket, deux par deux.
- **Tour 2j** : les vainqueurs du tour précédent contre les perdants du tour j + 1 du winner bracket. Un tour sur deux, ces perdants arrivent en ordre inversé : deux participants qui viennent de la même moitié du winner bracket se croisent ainsi le plus tard possible.
- **Tour 2j + 1** : les vainqueurs du tour précédent entre eux.
- **Dernier tour** (finale du loser bracket) : le survivant du loser bracket contre le perdant de la finale du winner bracket.

Avec 2 participants, il n'y a pas de loser bracket : le perdant du seul match du winner bracket va directement en grande finale.

Exemple avec 8 participants :

```mermaid
flowchart LR
  subgraph W[Winner bracket]
    W1["W1 : 4 matchs"] --> W2["W2 : 2 matchs"] --> W3["W3 : finale"]
  end
  subgraph L[Loser bracket]
    L1["L1 : 2 matchs"] --> L2["L2 : 2 matchs"] --> L3["L3 : 1 match"] --> L4["L4 : finale"]
  end
  W1 -. perdants .-> L1
  W2 -. perdants, ordre inversé .-> L2
  W3 -. perdant .-> L4
  W3 --> GF["GF : grande finale"]
  L4 --> GF
  GF -. si le loser bracket gagne .-> GF2["GF2 : reset"]
```

### Grande finale et reset

Avec `grandFinalReset` (activé par défaut), si le participant venu du loser bracket gagne la grande finale, chacun des deux a perdu une fois : ils rejouent un match décisif, le reset (`GF2`). Si c'est le vainqueur du winner bracket qui gagne, le reset passe au statut `NOT_NEEDED` et le tournoi est terminé. Sans reset, le vainqueur de la grande finale est champion dans tous les cas.

### Exempts

Les exempts du 1er tour du winner bracket tombent sur les meilleurs seeds, comme en élimination simple. Un match exempt n'a pas de perdant, et le vide se propage dans le loser bracket :

- un match qui ne peut recevoir qu'un participant devient un exempt (`bye`) : ce participant passe sans jouer ;
- un match qui ne peut recevoir personne est supprimé de l'arbre, et le slot qu'il alimentait devient un exempt.

Avec 5 participants, par exemple, les seeds 2 et 3 sont exempts au 1er tour : le match du loser bracket qui devait opposer leurs perdants (`L1-M2`) disparaît, et le perdant de `W2-M1` passe le tour 2 du loser bracket sans jouer. Les identifiants des autres matchs ne changent pas ; `order` est renuméroté sans trou.

## Ce que contient l'arbre

| Champ du moteur  | Rôle                                                                    | Dans le [modèle de données](modele-de-donnees-v1.md) |
| ---------------- | ----------------------------------------------------------------------- | ---------------------------------------------------- |
| `id`             | `W2-M1`, `L3-M2`, `GF`, `GF2`                                           | Clé de correspondance, à garder côté API             |
| `side`           | `WINNER`, `LOSER` ou `GRAND_FINAL`                                      | `Match.bracket` (`BracketCote`)                      |
| `round`          | Tour dans son arbre ; grande finale au tour 1, reset au tour 2          | `Match.tour`                                         |
| `order`          | Position dans l'étape, dans un ordre de jeu possible                    | `Match.ordre`                                        |
| `winnerTo`       | Match et slot du vainqueur                                              | `matchSuivantVainqueurId`, `slotSuivantVainqueur`    |
| `loserTo`        | Pour le winner bracket : match et slot du perdant dans le loser bracket | `matchSuivantPerdantId`, `slotSuivantPerdant`        |
| `loserPlacement` | Place de l'éliminé, pour un match du loser bracket                      | Sert à `ClassementEtape.rang`                        |
| `bye`            | Exempt : non joué                                                       | Comme en élimination simple : pas de ligne `Match`   |

Le reset n'est relié à la grande finale par aucun lien `winnerTo` ou `loserTo` : il ne se joue que sous condition, et ses deux participants sont ceux de la grande finale.

L'ordre des matchs alterne les arbres : 1er tour du winner bracket, puis, pour chaque tour suivant du winner bracket, ce tour et les deux tours du loser bracket qui en dépendent, et enfin la grande finale et le reset. Chaque match vient après ceux qui l'alimentent.

## Calcul de l'état

`computeDoubleEliminationState(arbre, résultats)` fonctionne comme pour l'élimination simple : statuts `BYE`, `WAITING`, `READY`, `COMPLETED`, plus `NOT_NEEDED` pour un reset inutile.

### Places finales

- 1 et 2 : vainqueur et perdant du match qui décide du titre (le reset s'il est joué, sinon la grande finale) ;
- les éliminés du loser bracket : la place indiquée par `loserPlacement`, partagée par tous les éliminés d'un même tour. Pour 8 participants : 3, 4, 5-6, 7-8 ;
- `null` tant que le participant est en course.

Dans un tableau complet, chaque match du loser bracket élimine un participant : la place de ses éliminés est le nombre de participants encore en course après ce tour, plus un.

### Erreurs

Celles de l'élimination simple (`UNKNOWN_MATCH`, `BYE_MATCH`, `MATCH_NOT_READY`, `RESULT_MISMATCH`, `INVALID_RESULT`), plus :

| Erreur             | Cause                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------- |
| `RESET_NOT_NEEDED` | Un résultat vise le reset alors que le vainqueur du winner bracket a gagné la grande finale |

À la génération : `NOT_ENOUGH_PARTICIPANTS`, `DUPLICATE_PARTICIPANT` et `INVALID_SEEDS`, comme pour l'élimination simple.

## Tests

En plus des cas détaillés (structure à 8, 2 et 5 participants, reset, erreurs), les tests jouent des tournois de 2 à 33 participants, avec les favoris gagnants puis avec des résultats tirés au hasard, et vérifient :

- 2N - 2 matchs joués sans reset, 2N - 1 avec ;
- chacun sauf le champion perd exactement deux fois, le champion au plus une fois ;
- tout le monde a une place à la fin ;
- jamais deux exempts face à face, et chaque match ne dépend que de matchs placés avant lui.

## Limites connues

- **Pas de « split » du loser bracket.** Certains tournois renvoient les perdants du winner bracket selon un autre schéma, pour éviter les revanches sur de grands tableaux ; seul le schéma classique (inversion un tour sur deux) est proposé.
- **Exempts en base**, comme pour l'élimination simple : pas de ligne `Match` (voir « Lancer une étape » dans [`docs/api/`](../api/)). Un perdant du winner bracket qui entrerait dans un exempt du loser bracket est envoyé directement au match suivant.
