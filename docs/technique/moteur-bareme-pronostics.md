# Moteur : barème des pronostics

Note technique de #45. Elle décrit le calcul des points des pronostics de match : ceux saisis match par match (#42) et ceux d'un arbre complet (#43). Elle applique la décision [ADR-003](../adr/003-resultats-source-de-verite.md) : `points = g(pronostics, résultats, barème)`.

- Code : [`packages/engine/src/prediction-scoring.ts`](../../packages/engine/src/prediction-scoring.ts).
- Tests : [`prediction-scoring.test.ts`](../../packages/engine/src/prediction-scoring.test.ts), dont un arbre à élimination simple joué tour par tour, puis corrigé.

## En bref

- **Deux fonctions.** `scorePredictions(pronostics, résultats, barème)` donne les points de chaque pronostic et le total de chaque pronostiqueur. `diffPredictionScores(avant, après)` liste les pronostics dont les points ont changé entre deux calculs.
- **Pure et idempotente** : pas d'accès à la base, pas d'exception, des erreurs nommées dans un `Result`. Relancé avec les mêmes entrées, le calcul donne les mêmes points, quel que soit l'ordre des résultats.
- **Déclenchée par les résultats.** Chaque nouveau résultat, ou chaque correction, relance le calcul complet ; il n'y a pas de mise à jour ciblée à maintenir.

## Barème

| Champ        | Rôle                                                                    | Par défaut                   |
| ------------ | ----------------------------------------------------------------------- | ---------------------------- |
| `winner`     | Points pour le bon vainqueur, ou le bon match nul                       | `[10, 20, 40, 80, 160, 320]` |
| `exactScore` | Bonus, en plus, pour le score exact en manches                          | `[5, 10, 20, 40, 80, 160]`   |
| `forfeit`    | Match décidé par forfait : `COUNT` compte le vainqueur, `CANCEL` annule | `COUNT`                      |

`winner` et `exactScore` acceptent un nombre (le même à chaque tour) ou une liste : l'élément i vaut pour le tour i + 1, et la dernière valeur s'applique au-delà. Les points croissent donc selon le tour. Les valeurs sont des entiers positifs ou nuls, comme `Pronostic.pointsObtenus`. Le barème d'une étape vit dans `Etape.config`.

## Entrées

**Un pronostic** (`MatchPrediction`) : son identifiant, le pronostiqueur, le match, le vainqueur prédit (`null` pour un match nul, en poules ou en ronde suisse) et, si le spectateur l'a donné, le score prédit en manches. Le vainqueur doit avoir strictement plus de manches dans le score prédit ; un nul prédit, autant que l'autre.

**Un résultat** (`MatchOutcome`) : le match, son tour, ses deux participants réels et son résultat (`PLAYED` avec les manches, ou `FORFEIT`), sous la même forme que dans les formats du moteur. `null` signifie que le match n'est pas encore joué.

Le **tour** fixe les points. En élimination simple, c'est `EliminationMatch.round`. Pour les autres formats, l'API choisit : tour du winner bracket, grande finale au-dessus du dernier tour, ou 1 partout pour des poules.

## Calcul d'un pronostic

| Situation                                 | Statut     | Points                  |
| ----------------------------------------- | ---------- | ----------------------- |
| Pas de résultat                           | `PENDING`  | 0                       |
| Forfait avec `forfeit: "CANCEL"`          | `CANCELED` | 0                       |
| Mauvais vainqueur                         | `SCORED`   | 0                       |
| Bon vainqueur                             | `SCORED`   | `winner` du tour        |
| Bon vainqueur et score exact (match joué) | `SCORED`   | `winner` + `exactScore` |

`SCORED` et `CANCELED` correspondent à `PronosticStatut` ; `PENDING` laisse le statut en base inchangé (`SUBMITTED` ou `LOCKED`). Un forfait compté ne donne jamais le bonus : il n'y a pas de score joué.

**Arbre complet.** Avant le calcul, l'API résout le vainqueur que le spectateur a choisi pour chaque match, en propageant ses propres choix d'un tour à l'autre. Ce vainqueur peut ne pas être dans le match réel : le pronostic vaut alors 0. Le vainqueur est jugé seul, quel que soit l'adversaire, mais le bonus exige le bon score face au bon adversaire : un spectateur qui prédit une finale p1-p2 gagnée 2-0 a les points du vainqueur si p1 gagne la vraie finale contre p3, sans le bonus.

## Sortie

- `predictions` : un score par pronostic, dans l'ordre reçu : statut, points, bon vainqueur, score exact.
- `totals` : un total par pronostiqueur (points, pronostics évalués, bons vainqueurs, scores exacts), par points décroissants puis par identifiant. Le classement lui-même, avec ses ex aequo, ses saisons et sa pagination, relève de #47.

## Recalcul et historique

Après une correction, l'API relance `scorePredictions` sur tous les résultats, puis appelle `diffPredictionScores(ancien, nouveau)`. Elle obtient les seuls pronostics dont le statut ou les points changent, avec l'ancienne et la nouvelle valeur : ce sont les lignes à réécrire, et à consigner dans l'historique des points (#64). Un recalcul ne touche jamais au pronostic lui-même, seulement à ses points.

## Erreurs

| Code                   | Cas                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `INVALID_SCORING`      | Barème vide, négatif ou non entier                                                  |
| `DUPLICATE_OUTCOME`    | Deux résultats pour le même match                                                   |
| `INVALID_OUTCOME`      | Tour inférieur à 1, participants identiques, score ou forfait hors des participants |
| `DUPLICATE_PREDICTION` | Même identifiant deux fois, ou deux pronostics d'un spectateur sur un match         |
| `INVALID_PREDICTION`   | Score prédit mal formé ou incohérent avec le vainqueur prédit                       |

## Limites connues

- **Matchs à deux participants.** Un lobby FFA se pronostique autrement (classement, Pick'em) : ce n'est pas couvert ici.
- **Pas de points partiels** pour un score proche (bon écart, bon nombre de manches du vainqueur). Un barème plus fin s'ajoutera au besoin.
- **Pick'em** : leurs points (`Question.pointsBase`) relèvent de la résolution des Pick'em (#63).
