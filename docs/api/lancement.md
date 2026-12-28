# Lancer une étape (Issue #29)

## Vue d'ensemble

Lancer une étape, c'est passer de « une configuration et des inscrits » à « des matchs à jouer » : l'API sème les participants confirmés, demande au moteur de générer l'arbre, les poules, la ronde ou les lobbies, et écrit les matchs en base.

```
POST /tournois/:tournoiId/etapes/:id/lancer     (admin)
```

La réponse est `{ etape, participants, matchs }` : l'étape passée en `LIVE`, le nombre de participants qui la jouent, et le nombre de lignes `Match` créées.

**Seule la première étape se lance ici.** Les suivantes se génèrent à partir des qualifiés de la précédente, ce qui demande les résultats de celle-ci. Lancer une autre étape répond `409`.

## Ce qui doit être vrai pour lancer

| Condition                                                                 | Sinon                                                         |
| ------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Le tournoi existe et n'est ni `COMPLETED` ni `ARCHIVED`                   | `404` / `409`                                                 |
| L'étape est la première, et encore `UPCOMING`                             | `409`                                                         |
| **Aucune demande d'inscription n'attend** une décision (`PENDING`)        | `409`, avec le nombre de demandes en attente                  |
| L'enchaînement d'étapes est prêt, **avec le vrai nombre de participants** | `409`, avec la liste des problèmes (voir [Étapes](etapes.md)) |
| Le seeding est valide (voir plus bas)                                     | `400`                                                         |

C'est ici que « le nombre de qualifiés ≤ le nombre de participants » est enfin vérifié pour de bon : à la configuration, le nombre d'inscrits n'était pas connu.

Un tournoi encore en `DRAFT` peut être lancé : l'API n'a pour l'instant aucune route pour le publier (`UPCOMING`), et le lancement le passe directement en `LIVE`.

Les participants sont les inscriptions **confirmées** (`CONFIRMED`) à cet instant, pas celles que l'admin avait sous les yeux : le tournoi est verrouillé pendant le lancement, une inscription ou un désistement simultané attend la fin, puis trouve un tournoi lancé et se fait refuser. La liste d'attente reste telle quelle.

## Le seeding

La méthode se règle sur l'étape. Ce que l'admin fournit au lancement en dépend :

| Méthode           | Corps de la requête                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| `RANDOM` (défaut) | rien                                                                                                                |
| `MANUAL`          | `{ "ordre": ["inscription-1", "inscription-2", …] }` : toutes les inscriptions confirmées, du seed 1 au dernier     |
| `RANKING`         | `{ "valeurs": { "inscription-1": 1900, … } }` : une valeur par inscription, dans le sens `ASC` ou `DESC` de l'étape |

Fournir ce que la méthode n'utilise pas est refusé (`400`) : l'admin croirait avoir imposé un ordre qui serait ignoré. Un identifiant inconnu, un participant manquant ou en double dans `ordre` est refusé de la même façon, avec le code du moteur.

- **Aléatoire** : la graine est tirée au lancement si l'étape n'en a pas, **puis rangée dans la configuration de l'étape**. Le tirage se rejoue donc à l'identique, et la graine de l'étape est celle qui a servi. Avec une graine donnée à la configuration, deux lancements des mêmes participants donnent le même seeding.
- **Par classement** : les inscrits sans valeur passent après les autres, et les ex aequo gardent leur ordre d'inscription.

Le seed obtenu est écrit dans `Inscription.seed`. Ce champ porte le seed de la première étape.

## Ce qui est généré, par format

| Format               | Matchs créés                                                    | Particularités                                                  |
| -------------------- | --------------------------------------------------------------- | --------------------------------------------------------------- |
| `SINGLE_ELIMINATION` | Tout l'arbre, petite finale comprise                            | Les exempts n'ont pas de ligne (voir ci-dessous)                |
| `DOUBLE_ELIMINATION` | Winner bracket, loser bracket, grande finale et son reset       | Idem ; `bracket` vaut `WINNER`, `LOSER` ou `GRAND_FINAL`        |
| `GROUP_STAGE`        | Tous les matchs de toutes les poules, aller-retour compris      | `Match.groupe` porte le numéro de la poule                      |
| `SWISS`              | **La 1re ronde seulement**                                      | Les rondes suivantes dépendent des résultats                    |
| `FFA`                | Un match par lobby, avec tous ses participants (un slot chacun) | `Match.bestOf` est le nombre de manches du lobby, toutes jouées |

Les participants de chaque match sont des `MatchParticipant`, avec leur `slot` (0 et 1 pour un duel). Un slot qui sera rempli par le résultat d'un match précédent est créé **sans inscription** (`inscriptionId` nul). Les liens vers le match suivant (`matchSuivantVainqueur`, `matchSuivantPerdant` et leurs slots) sont écrits une fois tous les matchs créés.

### Les exempts d'une élimination n'ont pas de ligne

Un exempt n'est pas joué : son occupant passe d'office au tour suivant. L'API ne crée donc **aucune ligne `Match`** pour lui, et agit selon qui passe :

- un participant déjà connu (un seed) est placé directement dans le slot du match qu'il rejoint ;
- un participant pas encore connu (le perdant d'un match du winner bracket qui entrerait dans un exempt du loser bracket) est attendu : le match qui l'enverrait dans l'exempt l'envoie directement plus loin.

Conséquence : `Match.ordre` peut avoir des trous (5 participants donnent un tableau de 8, dont 3 matchs sont des exempts). Il reste unique dans l'étape et croissant dans l'ordre de jeu.

### Le reset de la grande finale

Le match de reset (`GF2`) n'a aucun lien entrant, et ses deux slots restent vides. Le moteur ne le tient pas pour un « match suivant » : il reprend les deux participants de la grande finale, et seulement si le vainqueur du loser bracket la gagne. C'est le calcul de l'état, à partir des résultats, qui le désigne le moment venu.

### Ronde suisse : l'exempt d'une ronde

Avec un nombre impair de participants, l'exempt de la ronde est un `Match` **terminé, à un seul participant**. Pour redonner les rondes au moteur, un match à un seul participant est un exempt. Il est rangé après les vrais matchs de la ronde.

Le nombre de rondes est fixé au lancement et rangé dans la configuration (`rondes`, par défaut ⌈log₂ N⌉), pour que les rondes suivantes et le classement partent du même total.

## Les tours et le BO

`Match.tour` est celui du moteur, sauf pour la double élimination : la **grande finale est rangée au-dessus du dernier tour du winner bracket** (tour `winnerRounds + 1`, son reset `winnerRounds + 2`), parce que c'est ce que lit le barème des pronostics pour savoir combien vaut un match. Le moteur, lui, la numérote 1 dans son propre arbre.

`Match.bestOf` vient de la configuration : l'exception du tour si l'admin en a donné une, sinon le BO par défaut. Deux précisions :

- **le loser bracket joue toujours le BO par défaut** : il reprend les mêmes numéros de tour que le winner bracket, un BO « du tour 3 » y serait ambigu ;
- **un FFA n'a pas de BO** : `bestOf` y porte son nombre de manches.

## Ce qui n'est pas là

- **Les étapes suivantes.** Elles se génèrent à partir des qualifiés de la précédente (`qualify`), donc des résultats, qui n'existent qu'avec la saisie des résultats (#32).
- **Les rondes suisses suivantes**, pour la même raison.
- **Les manches.** Leurs lignes (`Manche`) se créent avec la saisie des résultats : voir [Saisir un résultat](resultats.md).
- **La publication d'un tournoi** (`DRAFT` → `UPCOMING`) : aucune route ne le fait. Tant que ce n'est pas le cas, les inscriptions des joueurs (#30), qui demandent `UPCOMING`, ne s'ouvrent pas par l'API.
