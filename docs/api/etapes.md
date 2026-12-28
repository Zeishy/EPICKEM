# Étapes d'un tournoi (Issue #21)

## Vue d'ensemble

Un tournoi est une suite d'**étapes** : par exemple des poules, puis un tableau à élimination. Chaque étape a un **format** (élimination simple, double élimination, poules, ronde suisse, FFA) et une **configuration** : BO par tour, barème, départage, seeding, qualification vers l'étape suivante.

La configuration est rangée dans `Etape.config`. Elle est validée contre le format de l'étape et complétée par ses valeurs par défaut : ce qui est stocké est complet, le lancement de l'étape (#29) n'a rien à deviner.

Les étapes se lisent publiquement (sauf pour un tournoi sur invitation, qui reste invisible : `404`). Toute écriture est réservée au rôle `ADMIN`, et **seulement tant que le tournoi n'est pas lancé** : une fois le tournoi `LIVE`, `COMPLETED` ou `ARCHIVED`, ou une étape démarrée, les étapes ne se modifient plus (`409`).

## Routes

| Route                                          | Rôle    | Effet                                                       |
| ---------------------------------------------- | ------- | ----------------------------------------------------------- |
| `GET /tournois/:tournoiId/etapes`              | public  | Les étapes, dans l'ordre de jeu                             |
| `POST /tournois/:tournoiId/etapes`             | `ADMIN` | Ajoute une étape, en dernier ou à `ordre` (`201`)           |
| `PATCH /tournois/:tournoiId/etapes/:id`        | `ADMIN` | Modifie les champs fournis                                  |
| `PUT /tournois/:tournoiId/etapes/ordre`        | `ADMIN` | Réordonne : `{ "ordre": ["id2", "id1", …] }`                |
| `DELETE /tournois/:tournoiId/etapes/:id`       | `ADMIN` | Supprime l'étape, les suivantes remontent d'un rang (`204`) |
| `GET /tournois/:tournoiId/etapes/verification` | `ADMIN` | Dit si l'enchaînement est prêt à être lancé                 |

**Création :**

```json
{
  "nom": "Phase de poules",
  "type": "GROUP_STAGE",
  "format": "GROUP_STAGE",
  "config": {
    "poules": 4,
    "bareme": { "victoire": 3, "nul": 1, "defaite": 0 },
    "qualification": { "parGroupe": 2, "seeding": "CROSS" }
  }
}
```

Le `type` (`QUALIFICATION`, `GROUP_STAGE`, `PLAYOFF`, `GRAND_FINAL`) décrit le rôle de l'étape dans le tournoi ; le `format` décide de la mécanique. Le `type` est une étiquette : aucune règle ne le relie au format.

`PATCH` remplace `config` **en entier** : elle n'est pas fusionnée avec l'ancienne. Changer de `format` exige de fournir la configuration qui va avec. Le déplacement d'une étape passe par `PUT …/ordre`, jamais par `PATCH`.

## Configuration par format

Chaque format n'accepte que ses réglages : un réglage inconnu, ou d'un autre format, est refusé (`400`) plutôt qu'ignoré. Un BO sur un FFA, ou un barème sur une élimination simple, est une erreur de saisie.

| Format               | Réglages propres                                                                                               | Obligatoires                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `SINGLE_ELIMINATION` | `petiteFinale` (non par défaut)                                                                                | aucun                            |
| `DOUBLE_ELIMINATION` | `reinitialisationGrandeFinale` (oui par défaut)                                                                | aucun                            |
| `GROUP_STAGE`        | `poules`, `matchsRetour` (1 ou 2), `bareme`, `departage`                                                       | `poules`                         |
| `SWISS`              | `rondes` (par défaut ⌈log₂ N⌉ au lancement), `bareme`, `pointsExempt`, `departage`                             | aucun                            |
| `FFA`                | `tailleLobby`, `manches`, `pointsPlacement` (points par place : le 1er élément pour la 1re place), `departage` | `tailleLobby`, `pointsPlacement` |

Réglages communs :

- **`bestOf`** (tous sauf FFA) : `{ "defaut": 3, "parTour": { "4": 5 } }`. BO1, BO3 ou BO5 ; `parTour` donne les exceptions, les tours se numérotant à partir de 1. Défaut : BO1. Un FFA n'a pas de BO : un lobby joue un nombre de `manches`.
- **`seeding`** : `{ "type": "MANUAL" }`, `{ "type": "RANDOM", "graine": "…" }` (la même graine redonne le même tirage) ou `{ "type": "RANKING", "direction": "ASC" | "DESC" }` (`ASC` : la plus petite valeur est seed 1, une place ; `DESC` : la plus grande, un Elo). Défaut : `RANDOM`. Seule la **méthode** se règle ici : l'ordre d'un seeding manuel et les valeurs d'un classement dépendent des participants, fournis au lancement (#29).
- **`bareme`** (poules, ronde suisse) : points d'une `victoire`, d'un `nul`, d'une `defaite`. Défaut 3 / 1 / 0. Une victoire doit rapporter plus qu'une défaite.
- **`departage`** : critères appliqués dans l'ordre, chacun une fois. Poules et suisse : `HEAD_TO_HEAD`, `GAME_DIFFERENCE`, `BUCHHOLZ`, `SEED`. FFA : `WINS`, `COUNTBACK`, `LAST_GAME`, `BONUS`, `SEED`. Ces valeurs sont celles du moteur ; l'API ne compile plus si le moteur en ajoute une qu'elle ne connaît pas.
- **`qualification`** : `{ "parGroupe": 2, "seeding": "BY_RANK" | "CROSS", "egalite": "ERREUR" | "ORDRE" }`. Les K premiers de chaque groupe passent à l'étape suivante. Sans poules, il n'y a qu'un groupe : `parGroupe` est le nombre total de qualifiés. `CROSS` place les qualifiés en croix pour une élimination (1er d'un groupe contre 2e d'un autre). `egalite` règle le cas d'un ex aequo à la limite : `ERREUR` refuse et laisse l'organisateur trancher, `ORDRE` suit le classement.

## Validation de cohérence

La cohérence se vérifie sur l'enchaînement, pas étape par étape : combien de participants chaque étape reçoit découle de ce que l'étape précédente qualifie. Elle est calculée par une fonction pure (`verifierCoherence`), à deux moments :

- **À chaque écriture** (ajout, modification, réordonnancement), sans nombre de participants. Les inscrits changent tant que le tournoi n'est pas lancé, on ne vérifie donc que ce que les configurations déterminent seules : 4 qualifiés ne peuvent pas alimenter 3 poules de 2.
- **À la demande**, par `GET …/etapes/verification?participants=16`, et au lancement (#29), avec le vrai nombre de participants. C'est là que « le nombre de qualifiés ≤ le nombre de participants » se vérifie.

Trois gravités :

| Gravité         | Sens                                                                       | Effet                           |
| --------------- | -------------------------------------------------------------------------- | ------------------------------- |
| `ERREUR`        | Ne peut jamais fonctionner                                                 | L'écriture est refusée (`400`)  |
| `A_COMPLETER`   | Correct mais inachevé (une étape suit sans que la qualification soit dite) | S'enregistre, empêche de lancer |
| `AVERTISSEMENT` | Probablement pas voulu (une qualification sur la dernière étape)           | Ne bloque rien                  |

Les erreurs détectées :

| Code                                    | Cas                                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| `QUALIFIES_INSUFFISANTS`                | Moins de 2 qualifiés pour alimenter l'étape suivante                                   |
| `QUALIFIES_SUPERIEURS_AUX_PARTICIPANTS` | Plus de qualifiés que de participants                                                  |
| `QUALIFIES_SUPERIEURS_AU_GROUPE`        | Plus de qualifiés par poule que la plus petite poule n'a de participants               |
| `POULES_TROP_NOMBREUSES`                | Moins de 2 participants par poule                                                      |
| `PETITE_FINALE_PARTICIPANTS`            | Petite finale avec moins de 4 participants                                             |
| `TROP_DE_RONDES`                        | Plus de rondes suisses que N − 1 (N pair) ou N (N impair)                              |
| `PARTICIPANTS_INSUFFISANTS`             | Moins de 2 participants à l'entrée d'une étape                                         |
| `CROISE_NON_APPLICABLE`                 | Placement croisé sans 2 qualifiés par groupe, ou sans nombre de groupes puissance de 2 |
| `CROISE_FORMAT_SUIVANT`                 | Placement croisé vers une étape qui n'est pas une élimination                          |

**Une modification n'est refusée que pour les erreurs qu'elle introduit.** Un enchaînement déjà cassé, par une suppression par exemple, ne bloque pas la modification qui le répare. Pour la même raison, **la suppression ne vérifie rien** : c'est souvent le premier geste pour corriger un enchaînement.

Quand deux étapes se corrigent l'une l'autre, l'ordre des modifications compte : on abaisse d'abord l'étape aval (moins de poules), puis l'étape amont.

## Ce qui reste à #29

La configuration dit comment une étape se joue ; elle ne dit pas qui y joue. L'ordre d'un seeding manuel, la répartition en poules, les exempts d'une ronde suisse et le tirage d'une graine absente sont produits au lancement de l'étape. Le moteur laisse ouverte la question de l'endroit où les ranger ([poules](../technique/moteur-poules.md), [ronde suisse](../technique/moteur-ronde-suisse.md)) : elle se tranche avec #29, qui est le premier à en avoir besoin.
