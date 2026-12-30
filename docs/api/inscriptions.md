# Inscriptions aux tournois (Issue #30)

## Vue d'ensemble

Un joueur s'inscrit à un tournoi, ou l'admin l'y inscrit. Selon le tournoi, l'inscription est confirmée tout de suite, mise en liste d'attente s'il n'y a plus de place, ou soumise à la validation de l'admin. Un joueur qui se désiste libère sa place, et le premier de la liste d'attente la prend.

Cette page décrit les tournois **en solo**. Pour un tournoi par équipes, l'inscription passe par une équipe : un joueur seul reçoit `409`.

## Trois réglages sur le tournoi

Ils se règlent à la création et à la modification du tournoi (`POST` et `PATCH /tournois`).

| Réglage             | Valeurs                                   | Effet                                                                             |
| ------------------- | ----------------------------------------- | --------------------------------------------------------------------------------- |
| `modeInscription`   | `OUVERTE` (défaut), `VALIDATION`, `ADMIN` | Qui peut inscrire un participant, voir ci-dessous                                 |
| `places`            | entier ≥ 1, ou `null` pour illimité       | Nombre de participants confirmés. Au-delà, liste d'attente                        |
| `champsInscription` | liste de champs, ou `null`                | Ce que l'admin demande en plus à l'inscription (pseudo en jeu, rang, plateforme…) |

**Les trois modes :**

- **`OUVERTE`** : tout utilisateur connecté s'inscrit. Il est confirmé s'il reste une place, sinon en liste d'attente.
- **`VALIDATION`** : tout utilisateur connecté peut demander. Sa demande attend la décision de l'admin et **ne prend pas de place** tant qu'elle n'est pas acceptée.
- **`ADMIN`** : seul l'admin inscrit, par la route dédiée. Pour un tournoi dont les participants viennent d'une qualification, ou d'une invitation. Un joueur reçoit `403`.

La visibilité du tournoi (`PUBLIQUE`, `INVITATION`) est indépendante du mode d'inscription. Un tournoi sur invitation reste invisible pour les non-admins (`404`) ; l'admin le remplit avec la route d'inscription par l'admin.

## Les champs personnalisés

```json
{
  "champsInscription": [
    { "cle": "pseudo_en_jeu", "libelle": "Pseudo en jeu", "type": "TEXTE", "obligatoire": true },
    { "cle": "rang", "libelle": "Rang", "type": "NOMBRE" },
    {
      "cle": "plateforme",
      "libelle": "Plateforme",
      "type": "LISTE",
      "options": ["PC", "PlayStation", "Xbox"]
    }
  ]
}
```

Trois types : `TEXTE` (500 caractères au plus), `NOMBRE`, `LISTE` (les `options` sont obligatoires, 2 au moins, distinctes). La `cle` commence par une minuscule et ne contient que des minuscules, chiffres et underscores ; elle est unique dans le tournoi, 20 champs au plus. C'est la clé, pas le libellé, qui range la réponse.

Le joueur répond dans `champs`, rangé par clé. Une clé que le tournoi ne demande pas est refusée, un champ obligatoire absent aussi (`400`, avec le champ en cause). Les réponses sont stockées dans `Inscription.champsPersonnalises`. Modifier les champs d'un tournoi n'altère pas les réponses déjà données.

## Routes

| Route                                          | Qui      | Effet                                             |
| ---------------------------------------------- | -------- | ------------------------------------------------- |
| `GET /tournois/:tournoiId/inscriptions`        | public   | Les participants (voir « Ce que chacun voit »)    |
| `GET /tournois/:tournoiId/inscriptions/me`     | connecté | Mon inscription, avec mon rang en liste d'attente |
| `POST /tournois/:tournoiId/inscriptions`       | connecté | M'inscrire (`201`)                                |
| `DELETE /tournois/:tournoiId/inscriptions/me`  | connecté | Me désinscrire (`204`)                            |
| `POST /tournois/:tournoiId/inscriptions/admin` | `ADMIN`  | Inscrire un participant (`201`)                   |
| `PATCH /tournois/:tournoiId/inscriptions/:id`  | `ADMIN`  | Accepter ou refuser une inscription               |

**Inscription par un joueur :**

```json
{ "champs": { "pseudo_en_jeu": "Faker", "plateforme": "PC" } }
```

Le joueur est créé à la première inscription, à partir du pseudo du compte. Le tournoi doit être publié et pas lancé : `409` « pas encore ouvertes » avant la publication (`DRAFT`), `409` « closes » une fois `LIVE`, `COMPLETED` ou `ARCHIVED`.

**Inscription par l'admin :**

```json
{ "utilisateurId": "cljq4z5k80000qz088z4z4z4z" }
```

```json
{ "pseudo": "Neo" }
```

Un seul des deux. `utilisateurId` désigne un compte existant. `pseudo` crée un **joueur sans compte** : c'est ce qui couvre les tournois en présentiel (babyfoot, plateau) dont les participants n'ont pas de compte. Deux participants d'un même tournoi ne peuvent pas porter le même pseudo, sans tenir compte de la casse.

L'inscription par l'admin est **confirmée d'office** : ni la validation ni la liste d'attente ne s'appliquent. Elle est possible quel que soit le mode, y compris `ADMIN`, et avant la publication. Elle n'exige pas les champs obligatoires, car un admin ne connaît pas toujours le rang d'un participant, mais elle vérifie le type de ce qui est donné. Si le tournoi est complet, elle répond `409` : il faut d'abord augmenter les places.

**Décision de l'admin :** `{ "statut": "CONFIRMED" }` accepte une demande en attente (elle va en liste d'attente si le tournoi est complet), `{ "statut": "REJECTED" }` refuse une inscription ou retire un participant et libère sa place. Une liste d'attente ne se confirme pas à la main : la promotion est automatique, et pour faire entrer quelqu'un de plus il suffit d'augmenter les places.

## Statuts d'une inscription

| Statut       | Sens                                                        | Prend une place |
| ------------ | ----------------------------------------------------------- | --------------- |
| `PENDING`    | Demande en attente de la décision de l'admin (`VALIDATION`) | non             |
| `CONFIRMED`  | Participant                                                 | **oui**         |
| `WAITLISTED` | Accepté, mais le tournoi est complet                        | non             |
| `REJECTED`   | Refusé, ou retiré par l'admin                               | non             |
| `WITHDRAWN`  | Désinscrit par le joueur                                    | non             |

Un joueur retiré peut se réinscrire : son inscription est rouverte et repart **au bout de la file**. Un joueur refusé par l'admin ne le peut pas (`409`) ; seul l'admin peut le réintégrer.

## Liste d'attente

Elle suit l'ordre de la demande (`inscritAt`, puis l'identifiant à égalité). Elle respecte un invariant : **s'il y a quelqu'un en liste d'attente, le tournoi est complet.** Trois gestes le maintiennent, en faisant entrer les suivants dans l'ordre :

- un participant confirmé se désiste, ou est refusé par l'admin ;
- l'admin augmente `places`, ou passe à `null` (illimité) : la file entière entre alors ;
- jamais l'inverse : baisser `places` n'évince personne, cela empêche seulement de nouvelles confirmations.

`GET …/inscriptions/me` donne `positionListeAttente` (à partir de 1) tant qu'on est en attente.

## Ce que chacun voit

| Qui      | Participants                                       | Détail                                                                  |
| -------- | -------------------------------------------------- | ----------------------------------------------------------------------- |
| Visiteur | Seulement les `CONFIRMED`                          | Pseudo et statut. **Jamais** les réponses personnalisées ni le check-in |
| Admin    | Toutes les inscriptions, filtrables par `?statut=` | Tout, réponses comprises                                                |

Un visiteur qui filtre sur un statut qu'il ne peut pas voir reçoit une liste vide, plutôt qu'un filtre écrasé en silence. Un tournoi invisible pour l'appelant répond `404` partout.

## Concurrence

Compter les places puis écrire est une course : deux inscriptions simultanées liraient « une place libre », se confirmeraient l'une et l'autre, et le tournoi dépasserait sa limite. Chaque écriture prend donc un **verrou sur la ligne du tournoi** (`SELECT … FOR UPDATE`) pour la durée de sa transaction : la seconde voit le résultat de la première. La même règle protège la promotion de la liste d'attente.

## Ce qui n'est pas là

- **Les équipes** : l'inscription d'une équipe, son effectif et les tailles min/max sont l'issue #31. La logique de places, de liste d'attente et de promotion est écrite pour être réutilisée.
- **Le check-in**, qui remplace les absents par la liste d'attente, est l'issue #34.
- **Un vrai mécanisme d'invitation** (liens, liste d'invités) n'existe pas. Un tournoi sur invitation est invisible hors admin, et l'admin y inscrit les participants lui-même.
