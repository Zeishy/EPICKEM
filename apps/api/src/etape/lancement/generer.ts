import {
  defaultSwissRounds,
  generateDoubleElimination,
  generateFfa,
  generateGroupStage,
  generateSingleElimination,
  pairSwissRound,
  seedParticipants,
  type SeededParticipant,
  type SeedingMethod,
} from "@epickem/engine";
import type { ConfigEtape } from "../etape.config.js";
import {
  construireArbre,
  construireFfa,
  construirePoules,
  construireRondeSuisse,
  type Plan,
} from "./plan.js";

/** Une erreur du lancement, avec un code stable pour les tests et un message pour l'admin. */
export interface ErreurLancement {
  code: string;
  message: string;
}

export type Resultat<T> = { ok: true; valeur: T } | { ok: false; erreur: ErreurLancement };

const ko = (code: string, message: string): { ok: false; erreur: ErreurLancement } => ({
  ok: false,
  erreur: { code, message },
});

// ---------------------------------------------------------------------------------------
// Seeding
// ---------------------------------------------------------------------------------------

/** Ce que l'admin fournit au lancement, selon la méthode de seeding de l'étape. */
export interface EntreesSeeding {
  /** Seeding manuel : les identifiants d'inscription, du seed 1 au dernier. */
  ordre?: readonly string[] | undefined;
  /** Seeding par classement : une valeur par inscription (une place, un Elo…). */
  valeurs?: Readonly<Record<string, number>> | undefined;
}

export interface Seeding {
  participants: SeededParticipant[];
  /** La graine d'un tirage aléatoire : à garder dans la configuration pour pouvoir le rejouer. */
  graine?: string | number;
}

const MESSAGES_MOTEUR: Record<string, string> = {
  DUPLICATE_PARTICIPANT: "un participant figure plusieurs fois",
  UNKNOWN_PARTICIPANT: "un identifiant ne correspond à aucun participant confirmé",
  MISSING_PARTICIPANT: "l'ordre doit nommer tous les participants confirmés, chacun une fois",
  INVALID_VALUE: "une valeur de classement n'est pas un nombre",
};

/**
 * Attribue un seed à chaque participant selon la méthode de l'étape.
 *
 * - `MANUAL` exige `ordre` ; `RANKING` exige `valeurs` ; `RANDOM` n'exige rien.
 * - Fournir ce que la méthode n'utilise pas est une erreur : l'admin croirait avoir imposé un
 *   ordre qui serait ignoré.
 *
 * `participants` est dans l'ordre d'inscription : c'est lui qui départage les ex aequo d'un
 * classement, ce qui rend le résultat reproductible.
 */
export function semer(
  participants: readonly string[],
  config: ConfigEtape["config"],
  entrees: EntreesSeeding,
  graineAleatoire: () => string,
): Resultat<Seeding> {
  const { seeding } = config;
  let methode: SeedingMethod;
  let graine: string | number | undefined;

  switch (seeding.type) {
    case "MANUAL":
      if (entrees.valeurs !== undefined) {
        return ko("VALEURS_INUTILES", "`valeurs` ne sert qu'à un seeding par classement");
      }
      if (entrees.ordre === undefined) {
        return ko(
          "ORDRE_REQUIS",
          "Cette étape a un seeding manuel : fournissez `ordre`, la liste des inscriptions du seed 1 au dernier",
        );
      }
      methode = { type: "MANUAL", order: entrees.ordre };
      break;
    case "RANDOM":
      if (entrees.ordre !== undefined || entrees.valeurs !== undefined) {
        return ko(
          "ENTREES_INUTILES",
          "Cette étape a un seeding aléatoire : `ordre` et `valeurs` ne servent pas",
        );
      }
      graine = seeding.graine ?? graineAleatoire();
      methode = { type: "RANDOM", seed: graine };
      break;
    case "RANKING":
      if (entrees.ordre !== undefined) {
        return ko("ORDRE_INUTILE", "`ordre` ne sert qu'à un seeding manuel");
      }
      if (entrees.valeurs === undefined) {
        return ko(
          "VALEURS_REQUISES",
          "Cette étape a un seeding par classement : fournissez `valeurs`, une valeur par inscription",
        );
      }
      methode = { type: "RANKING", values: entrees.valeurs, direction: seeding.direction };
      break;
  }

  const seeds = seedParticipants(participants, methode);
  if (!seeds.ok) {
    return ko(seeds.error, `Seeding impossible : ${MESSAGES_MOTEUR[seeds.error] ?? seeds.error}`);
  }
  return {
    ok: true,
    valeur: { participants: seeds.value, ...(graine !== undefined && { graine }) },
  };
}

// ---------------------------------------------------------------------------------------
// Génération
// ---------------------------------------------------------------------------------------

export interface Generation {
  plan: Plan;
  /**
   * Ce que le lancement fixe dans la configuration de l'étape : le nombre de rondes d'une ronde
   * suisse quand l'admin ne l'a pas donné. À fusionner dans `Etape.config`.
   */
  complements: Record<string, unknown>;
}

/**
 * Appelle le générateur du moteur pour le format de l'étape, et traduit son résultat en plan.
 *
 * Le moteur refuse ce qui est impossible (trop peu de participants, trop de poules…) ; ces
 * refus ne devraient pas arriver ici, la cohérence ayant été vérifiée avant, mais ils sont
 * rendus tels quels plutôt que masqués.
 */
export function genererPlan(
  etape: ConfigEtape,
  participants: readonly SeededParticipant[],
): Resultat<Generation> {
  switch (etape.format) {
    case "SINGLE_ELIMINATION": {
      const arbre = generateSingleElimination(participants, {
        thirdPlaceMatch: etape.config.petiteFinale,
      });
      if (!arbre.ok) return ko(arbre.error, `Le moteur refuse l'étape : ${arbre.error}`);
      const plan = construireArbre(arbre.value.matches, { bestOf: etape.config.bestOf });
      return { ok: true, valeur: { plan, complements: {} } };
    }

    case "DOUBLE_ELIMINATION": {
      const arbre = generateDoubleElimination(participants, {
        grandFinalReset: etape.config.reinitialisationGrandeFinale,
      });
      if (!arbre.ok) return ko(arbre.error, `Le moteur refuse l'étape : ${arbre.error}`);
      const plan = construireArbre(arbre.value.matches, {
        bestOf: etape.config.bestOf,
        winnerRounds: arbre.value.winnerRounds,
      });
      return { ok: true, valeur: { plan, complements: {} } };
    }

    case "GROUP_STAGE": {
      const poules = generateGroupStage(participants, {
        groupCount: etape.config.poules,
        legs: etape.config.matchsRetour,
      });
      if (!poules.ok) return ko(poules.error, `Le moteur refuse l'étape : ${poules.error}`);
      return {
        ok: true,
        valeur: { plan: construirePoules(poules.value, etape.config.bestOf), complements: {} },
      };
    }

    case "SWISS": {
      const rondes = etape.config.rondes ?? defaultSwissRounds(participants.length);
      const { bareme } = etape.config;
      const ronde = pairSwissRound({
        participants,
        rounds: [],
        results: {},
        options: {
          rounds: rondes,
          scoring: { win: bareme.victoire, draw: bareme.nul, loss: bareme.defaite },
          byePoints: etape.config.pointsExempt,
          tiebreakers: etape.config.departage,
        },
      });
      if (!ronde.ok) {
        return ko(ronde.error.code, `Le moteur refuse l'étape : ${ronde.error.code}`);
      }
      // Seule la 1re ronde existe au lancement : les suivantes dépendent des résultats. Le
      // nombre de rondes est fixé ici, dans la configuration, pour que les rondes suivantes et
      // le classement partent du même total.
      return {
        ok: true,
        valeur: {
          plan: construireRondeSuisse(ronde.value, etape.config.bestOf),
          complements: { rondes },
        },
      };
    }

    case "FFA": {
      const ffa = generateFfa(participants, {
        lobbySize: etape.config.tailleLobby,
        games: etape.config.manches,
      });
      if (!ffa.ok) return ko(ffa.error, `Le moteur refuse l'étape : ${ffa.error}`);
      return { ok: true, valeur: { plan: construireFfa(ffa.value), complements: {} } };
    }
  }
}
