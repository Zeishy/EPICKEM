# Jeux et statistiques (Issue #19)

## Vue d'ensemble

Un **jeu** est ce à quoi on joue dans un tournoi : e-sport, plateau, babyfoot, échecs. Un jeu déclare les **statistiques** relevées à chaque manche (éliminations, carte jouée, MVP…). L'administrateur saisit ces statistiques en même temps que le résultat (#32) ; elles alimentent ensuite les pages publiques et les classements.

Les routes de lecture sont publiques. Toute écriture est réservée au rôle `ADMIN` : un utilisateur connecté mais non administrateur reçoit `403`, un visiteur sans jeton `401`.

## Jeux

| Route                     | Rôle    | Effet                                               |
| ------------------------- | ------- | --------------------------------------------------- |
| `GET /jeux`               | public  | Liste paginée (`skip`, `take` ≤ 100, 20 par défaut) |
| `GET /jeux/:id`           | public  | Un jeu, avec ses statistiques                       |
| `GET /jeux/by-slug/:slug` | public  | Idem, par slug                                      |
| `POST /jeux`              | `ADMIN` | Crée un jeu (`201`)                                 |
| `PATCH /jeux/:id`         | `ADMIN` | Modifie les champs fournis                          |
| `DELETE /jeux/:id`        | `ADMIN` | Supprime le jeu et ses statistiques (`204`)         |

**Création :**

```json
{ "slug": "arene-5v5", "nom": "Arène 5v5", "editeur": "Atelier Démo" }
```

Le slug ne contient que des minuscules, des chiffres et des tirets. Il est unique (`409` sinon). `editeur` est facultatif.

**Suppression refusée (`409`)** tant qu'un tournoi utilise le jeu, ou qu'une de ses statistiques a déjà été relevée dans une manche : supprimer le jeu effacerait des résultats.

## Statistiques d'un jeu

| Route                                  | Rôle    | Effet                              |
| -------------------------------------- | ------- | ---------------------------------- |
| `GET /jeux/:jeuId/statistiques`        | public  | Liste, dans l'ordre de déclaration |
| `POST /jeux/:jeuId/statistiques`       | `ADMIN` | Déclare une statistique (`201`)    |
| `PATCH /jeux/:jeuId/statistiques/:id`  | `ADMIN` | Modifie le libellé ou les choix    |
| `DELETE /jeux/:jeuId/statistiques/:id` | `ADMIN` | Supprime la statistique (`204`)    |

### Les quatre types

| Type      | Ce que relève l'admin                                    | `options`                                 |
| --------- | -------------------------------------------------------- | ----------------------------------------- |
| `LISTE`   | Un choix dans une liste configurable (personnage, carte) | **Obligatoire** : 2 à 200 choix distincts |
| `ENTIER`  | Un nombre (éliminations, buts)                           | Interdit                                  |
| `BOOLEEN` | Oui ou non (premier sang, abandon)                       | Interdit                                  |
| `JOUEUR`  | Un joueur du match (MVP)                                 | Interdit                                  |

**Création :**

```json
{
  "cle": "carte",
  "libelle": "Carte",
  "type": "LISTE",
  "options": ["Citadelle", "Marais", "Canyon"]
}
```

La `cle` commence par une minuscule et ne contient que des minuscules, des chiffres et des underscores. Elle est unique **au sein du jeu** (`409` sinon). C'est elle, et non le libellé affiché, que l'import et le simulateur utilisent pour désigner la statistique.

### Ce qui ne se modifie pas

Le **type** et la **clé** sont immuables : des valeurs déjà relevées y sont rattachées. Un `PATCH` qui les contient est refusé (`400`), il n'est pas ignoré en silence. Pour changer de type, on supprime la statistique et on en crée une autre. Seuls `libelle` et, pour une `LISTE`, `options` se modifient.

Une statistique déjà relevée dans une manche ne peut plus être supprimée (`409`).

## Données de démonstration

`pnpm --filter @epickem/api db:seed` charge trois jeux fictifs, un par format :

| Jeu             | Format               | Statistiques                                                            |
| --------------- | -------------------- | ----------------------------------------------------------------------- |
| `arene-5v5`     | Équipe contre équipe | personnage, carte, éliminations, morts, assistances, premier sang, MVP  |
| `circuit-turbo` | Course en FFA        | véhicule, circuit, tours les plus rapides, meilleur tour, pole, abandon |
| `echecs`        | Duel 1v1             | ouverture, nombre de coups, victoire par abandon, joueur des blancs     |

Le seed est **idempotent** : on peut le relancer sans créer de doublon. Un jeu se retrouve par son slug, une statistique par sa clé ; leurs noms, libellés et choix sont remis à jour. Le type d'une statistique existante n'est jamais modifié. `pnpm bootstrap` l'appelle après les migrations.
