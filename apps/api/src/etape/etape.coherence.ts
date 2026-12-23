import { parseConfigEtape, type ConfigEtape } from "./etape.config.js";
import type { TournoiFormat } from "@prisma/client";

/**
 * Cohérence d'un enchaînement d'étapes.
 *
 * Fonction pure : elle lit les configurations et rend la liste des problèmes, sans toucher à la
 * base. Elle sert deux fois :
 *
 * - à chaque écriture (ajout, modification, réordonnancement), sans nombre de participants :
 *   le nombre d'inscrits bouge tant que le tournoi n'est pas lancé, on ne peut donc vérifier que
 *   ce que les configurations déterminent seules (une étape qui qualifie 4 participants ne peut
 *   pas alimenter 3 poules de 2) ;
 * - au lancement (#29) et à la demande de l'admin, avec le vrai nombre de participants, pour
 *   vérifier aussi que « le nombre de qualifiés ≤ le nombre de participants ».
 *
 * Trois gravités. `ERREUR` : la configuration ne peut jamais fonctionner, l'écriture est
 * refusée. `A_COMPLETER` : elle est correcte mais inachevée (une étape suivie d'une autre ne dit
 * pas qui se qualifie), ce qui n'empêche pas d'enregistrer mais empêche de lancer.
 * `AVERTISSEMENT` : elle est correcte mais probablement pas voulue.
 */

export type Gravite = "ERREUR" | "A_COMPLETER" | "AVERTISSEMENT";

export type CodeProbleme =
  | "CONFIG_ILLISIBLE"
  | "AUCUNE_ETAPE"
  | "QUALIFICATION_MANQUANTE"
  | "QUALIFICATION_INUTILE"
  | "QUALIFIES_INSUFFISANTS"
  | "QUALIFIES_SUPERIEURS_AUX_PARTICIPANTS"
  | "QUALIFIES_SUPERIEURS_AU_GROUPE"
  | "CROISE_NON_APPLICABLE"
  | "CROISE_FORMAT_SUIVANT"
  | "PARTICIPANTS_INSUFFISANTS"
  | "PETITE_FINALE_PARTICIPANTS"
  | "POULES_TROP_NOMBREUSES"
  | "TROP_DE_RONDES";

export interface Probleme {
  /** `Etape.ordre` de l'étape en cause, ou `null` pour le tournoi entier. */
  etape: number | null;
  code: CodeProbleme;
  gravite: Gravite;
  message: string;
}

export interface EtapeAVerifier {
  ordre: number;
  nom: string;
  format: TournoiFormat;
  /** Contenu de `Etape.config`, tel que stocké ou tel qu'il le serait. */
  config: unknown;
}

export interface OptionsCoherence {
  /** Nombre de participants à l'entrée de la première étape, quand on le connaît. */
  participants?: number;
}

const estPuissanceDeDeux = (n: number): boolean => n >= 1 && (n & (n - 1)) === 0;

const FORMATS_ELIMINATION: readonly TournoiFormat[] = ["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION"];

const pluriel = (n: number, singulier: string, pluriel_: string) =>
  `${n} ${n > 1 ? pluriel_ : singulier}`;

export function verifierCoherence(
  etapes: readonly EtapeAVerifier[],
  options: OptionsCoherence = {},
): Probleme[] {
  const problemes: Probleme[] = [];

  if (etapes.length === 0) {
    return [
      {
        etape: null,
        code: "AUCUNE_ETAPE",
        gravite: "A_COMPLETER",
        message: "Le tournoi n'a aucune étape",
      },
    ];
  }

  const triees = [...etapes].sort((a, b) => a.ordre - b.ordre);

  // Participants à l'entrée de l'étape courante. `undefined` : on ne le sait pas.
  let entrants: number | undefined = options.participants;

  triees.forEach((etape, index) => {
    const suivante = triees[index + 1];
    const signaler = (code: CodeProbleme, gravite: Gravite, message: string) =>
      problemes.push({
        etape: etape.ordre,
        code,
        gravite,
        message: `Étape « ${etape.nom} » : ${message}`,
      });

    const lue = parseConfigEtape(etape.format, etape.config);
    if (!lue.ok) {
      signaler("CONFIG_ILLISIBLE", "ERREUR", "la configuration enregistrée n'est pas valide");
      entrants = undefined;
      return;
    }

    verifierEntrants(lue.valeur, entrants, signaler);

    const { qualification } = lue.valeur.config;
    if (!qualification) {
      if (suivante) {
        signaler(
          "QUALIFICATION_MANQUANTE",
          "A_COMPLETER",
          `une étape suit (« ${suivante.nom} »), il faut dire combien de participants se qualifient`,
        );
      }
      entrants = undefined;
      return;
    }

    if (!suivante) {
      signaler(
        "QUALIFICATION_INUTILE",
        "AVERTISSEMENT",
        "c'est la dernière étape, personne ne se qualifie après elle",
      );
    }

    const groupes = lue.valeur.format === "GROUP_STAGE" ? lue.valeur.config.poules : 1;
    const qualifies = groupes * qualification.parGroupe;

    if (suivante && qualifies < 2) {
      signaler(
        "QUALIFIES_INSUFFISANTS",
        "ERREUR",
        `${pluriel(qualifies, "qualifié", "qualifiés")} ne suffit pas pour alimenter l'étape suivante, il en faut au moins 2`,
      );
    }

    if (entrants !== undefined) {
      if (lue.valeur.format === "GROUP_STAGE") {
        const plusPetitGroupe = Math.floor(entrants / groupes);
        if (qualification.parGroupe > plusPetitGroupe) {
          signaler(
            "QUALIFIES_SUPERIEURS_AU_GROUPE",
            "ERREUR",
            `${pluriel(qualification.parGroupe, "qualifié", "qualifiés")} par poule, mais la plus petite poule n'a que ${pluriel(plusPetitGroupe, "participant", "participants")}`,
          );
        }
      } else if (qualifies > entrants) {
        signaler(
          "QUALIFIES_SUPERIEURS_AUX_PARTICIPANTS",
          "ERREUR",
          `${pluriel(qualifies, "qualifié", "qualifiés")} pour ${pluriel(entrants, "participant", "participants")} seulement`,
        );
      }
    }

    if (qualification.seeding === "CROSS") {
      if (qualification.parGroupe !== 2 || !estPuissanceDeDeux(groupes)) {
        signaler(
          "CROISE_NON_APPLICABLE",
          "ERREUR",
          "le placement croisé demande 2 qualifiés par groupe et un nombre de groupes qui soit une puissance de 2 (1, 2, 4, 8…)",
        );
      }
      if (suivante && !FORMATS_ELIMINATION.includes(suivante.format)) {
        signaler(
          "CROISE_FORMAT_SUIVANT",
          "ERREUR",
          `le placement croisé ne vaut que pour une étape à élimination, or « ${suivante.nom} » ne l'est pas`,
        );
      }
    }

    entrants = qualifies;
  });

  return problemes;
}

/** Ce que le format exige du nombre de participants qu'il reçoit, quand on le connaît. */
function verifierEntrants(
  etape: ConfigEtape,
  entrants: number | undefined,
  signaler: (code: CodeProbleme, gravite: Gravite, message: string) => unknown,
): void {
  if (entrants === undefined) return;

  if (entrants < 2) {
    signaler(
      "PARTICIPANTS_INSUFFISANTS",
      "ERREUR",
      `${pluriel(entrants, "participant", "participants")} à l'entrée, il en faut au moins 2`,
    );
    return;
  }

  switch (etape.format) {
    case "SINGLE_ELIMINATION":
      if (etape.config.petiteFinale && entrants < 4) {
        signaler(
          "PETITE_FINALE_PARTICIPANTS",
          "ERREUR",
          `la petite finale demande au moins 4 participants, il y en a ${entrants}`,
        );
      }
      return;
    case "GROUP_STAGE":
      if (entrants < etape.config.poules * 2) {
        signaler(
          "POULES_TROP_NOMBREUSES",
          "ERREUR",
          `${pluriel(etape.config.poules, "poule", "poules")} demandent au moins ${etape.config.poules * 2} participants (2 par poule), il y en a ${entrants}`,
        );
      }
      return;
    case "SWISS": {
      const maximum = entrants % 2 === 0 ? entrants - 1 : entrants;
      if (etape.config.rondes !== undefined && etape.config.rondes > maximum) {
        signaler(
          "TROP_DE_RONDES",
          "ERREUR",
          `${pluriel(etape.config.rondes, "ronde", "rondes")} pour ${entrants} participants, le maximum est ${maximum}`,
        );
      }
      return;
    }
    case "DOUBLE_ELIMINATION":
    case "FFA":
      return;
  }
}

/** Les problèmes qui interdisent d'enregistrer la configuration. */
export const sontBloquants = (problemes: readonly Probleme[]): Probleme[] =>
  problemes.filter((probleme) => probleme.gravite === "ERREUR");

/** Vrai quand rien n'empêche de lancer : ni erreur, ni étape à compléter. Les avertissements ne bloquent pas. */
export const estPret = (problemes: readonly Probleme[]): boolean =>
  problemes.every((probleme) => probleme.gravite === "AVERTISSEMENT");
