# Saisir un résultat (Issue #32)

## Vue d'ensemble

L'administrateur saisit le résultat d'un match **manche par manche**, avec les statistiques du jeu. Chaque saisie fait avancer l'étape : le vainqueur d'un match d'arbre rejoint le match suivant, sans autre geste. Un résultat se corrige, et l'historique de ses versions est conservé.

Le résultat est la donnée de référence ([ADR-003](../adr/003-resultats-source-de-verite.md)) : tout le reste, qui joue quel match, qui est qualifié, est recalculé par le moteur.

## Routes

| Route                                  | Rôle    | Effet                                                              |
| -------------------------------------- | ------- | ------------------------------------------------------------------ |
| `GET /matchs/:matchId`                 | public  | Le match, ses participants, ses manches dans leur dernière version |
| `PUT /matchs/:matchId/manches/:numero` | `ADMIN` | Saisit la manche `numero`, ou la corrige si elle existe déjà       |

Un match d'un tournoi sur invitation n'est visible que de l'admin (`404` sinon), comme le tournoi lui-même.

## La saisie

```json
{
  "resultats": [
    { "participantId": "cm1-s0", "placement": 1, "score": 13 },
    { "participantId": "cm1-s1", "placement": 2, "score": 9 }
  ],
  "statistiques": [
    { "cle": "carte", "valeur": "Marais" },
    { "cle": "eliminations", "valeur": 7, "participantId": "cm1-s0" },
    { "cle": "mvp", "valeur": "id-du-joueur" }
  ],
  "raison": "erreur de saisie"
}
```

`participantId` est l'identifiant du participant **du match** (`MatchParticipant`), tel que le rend `GET /matchs/:id`. Tous les participants du match doivent figurer, une fois chacun.

### Places et scores

Le résultat d'un participant est sa **place** dans la manche, ou son **score** :

- sans places, elles se déduisent des scores : le plus haut score est la place 1, des scores égaux partagent leur place ;
- avec les places, les scores sont seulement enregistrés. C'est ce qu'il faut pour un jeu où le plus petit score gagne (un temps de course) ;
- un mélange (une place pour l'un, un score pour l'autre) est refusé.

Les places doivent être **cohérentes** : une place est le nombre de participants qui font mieux, plus un. `1, 2, 2, 4` est valide, `1, 1, 2` ne l'est pas. C'est la règle du moteur pour un FFA ; elle vaut aussi pour un duel (1-2, 2-1, et 1-1 pour une manche nulle, mais pas 2-2).

**Une manche nulle** (deux participants à la place 1) existe pour les échecs, les poules et la ronde suisse. Elle est **refusée en élimination** : aucun des deux ne passerait.

## Où en est le match

| Format                       | Le match est terminé quand…                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| Duel (arbre, poules, suisse) | un participant a gagné la majorité des manches (2 sur 3, 3 sur 5), ou toutes sont jouées   |
| Lobby (FFA)                  | toutes les manches sont jouées. Il n'y a pas de vainqueur de match : le classement le dira |

« Toutes sont jouées » est ce qui clôt un match sur un nul : une partie d'échecs nulle en BO1.

Les manches se saisissent **dans l'ordre**, sans trou : la prochaine est `n° (manches déjà saisies + 1)`. Une manche au-delà du BO du match est refusée (`400`), et une manche saisie alors que le match est décidé aussi (`409`). Le match passe `LIVE` à la première manche, `COMPLETED` quand il est décidé.

La réponse dit où en est le match, et ce que la saisie a fait avancer :

```json
{
  "matchId": "cm1",
  "numero": 1,
  "version": 1,
  "correction": false,
  "match": {
    "statut": "COMPLETED",
    "victoires": { "cm1-s0": 1, "cm1-s1": 0 },
    "termine": true,
    "vainqueurId": "cm1-s0",
    "nul": false
  },
  "avance": [{ "ordre": 3, "slot": 0, "inscriptionId": "ci1" }]
}
```

## L'avance de l'arbre

Pour l'élimination simple et double, chaque saisie demande au moteur l'état de **toute l'étape** avec les résultats, et range dans les matchs suivants les participants qu'il désigne : le vainqueur (et, vers le loser bracket ou la petite finale, le perdant). Rien n'est recalculé par l'API.

C'est possible parce que l'arbre du moteur se regénère à l'identique : la configuration de l'étape et les seeds (`Inscription.seed`) sont enregistrés, et les matchs de la base se retrouvent dans l'arbre par `Match.ordre`, qui est l'`order` du moteur.

Pour les poules, la ronde suisse et le FFA, un résultat ne déplace personne : il met à jour le match. Les classements, la fin d'étape et les rondes suivantes sont l'objet d'une suite.

## Les corrections

Une manche qui existe déjà est une **correction** :

- `raison` est **obligatoire** (litige, erreur de saisie…) ;
- le résultat n'est pas écrasé : une **nouvelle version** s'ajoute, avec son auteur et sa raison ;
- les statistiques de la manche sont remplacées (elles n'ont pas de version) ;
- l'événement part de nouveau, marqué comme correction.

Si la correction ne change pas le vainqueur du match, rien n'est déplacé. Si elle le change **avant** que la suite soit jouée, le match suivant change de participant.

**Une correction qui changerait le vainqueur d'un match dont la suite est déjà jouée est refusée** (`409`), avec le match en cause. Réinitialiser ces matchs est une décision de l'administrateur, que le recalcul en cascade (#64) prendra en charge ; en attendant, il faut corriger la suite d'abord.

De même, une correction qui déciderait le match plus tôt qu'avant (la manche 2 d'un BO3 devenue un 2-0) est refusée si une manche suivante existe : elle n'aurait pas dû être jouée.

## Les statistiques

Elles sont facultatives, et validées contre celles que le jeu déclare ([Jeux et statistiques](jeux.md)) :

| Type      | Valeur attendue                                |
| --------- | ---------------------------------------------- |
| `ENTIER`  | un entier positif ou nul (éliminations, buts)  |
| `BOOLEEN` | `true` ou `false` (premier sang)               |
| `LISTE`   | un des choix de la liste (personnage, carte)   |
| `JOUEUR`  | l'identifiant d'un joueur de ce match (le MVP) |

Une clé que le jeu ne déclare pas est refusée. `participantId` rattache la statistique à un participant (kills, personnage joué) ; sans lui, c'est celle de la manche (la carte). La même statistique ne se donne qu'une fois par participant.

Les statistiques par joueur au sein d'une équipe attendent les équipes (#31) : pour l'instant, elles se rattachent au participant.

## L'événement

Une fois la transaction terminée, `MatchResultRecorded` est émis, avec l'auteur, `isCorrection` et la raison. Il part à **chaque manche saisie**, pas seulement à la fin du match : le temps réel et les classements veulent la voir. S'il ne peut pas être émis, la saisie, déjà enregistrée, n'échoue pas.

L'événement ne porte que ce qui peut attendre (points des pronostics, classements des spectateurs, temps réel). L'avance de l'arbre n'en dépend pas : voir la décision 4 de l'[ADR-004](../adr/004-domain-event-bus.md).

## Ce qui est écrit

Tout, dans une seule transaction qui verrouille le tournoi (une saisie simultanée attend la fin de celle-ci) :

| Table               | Ce qui est écrit                                                                   |
| ------------------- | ---------------------------------------------------------------------------------- |
| `Manche`            | la manche, à la première saisie                                                    |
| `MancheResultat`    | une ligne par participant, **en ajout seul** : version, auteur, raison             |
| `StatistiqueValeur` | les statistiques de la manche (remplacées à une correction)                        |
| `MatchParticipant`  | le cache : manches gagnées (`score`), place finale d'un duel terminé (`placement`) |
| `Match`             | le statut, `commenceAt`, `termineAt`                                               |
| `MatchParticipant`  | pour un arbre, le participant des matchs suivants                                  |

## Ce qui n'est pas là

- **La fin d'étape** : classements (`ClassementEtape`), passage de l'étape en `COMPLETED`, du tournoi aussi.
- **La génération de l'étape suivante** à partir des qualifiés, et **la ronde suisse suivante**.
- **Les forfaits, disqualifications et retards** (#37).
- **L'historique des versions en lecture** : les versions sont écrites, pas encore exposées.
- **Les résultats déclarés par les participants** (#36) et l'import de fichier : ils arriveront au même point d'entrée.
