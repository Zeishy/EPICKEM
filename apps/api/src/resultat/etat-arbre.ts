import { computeDoubleEliminationState, computeSingleEliminationState } from "@epickem/engine";
import type { EliminationResult } from "@epickem/engine";
import type { Structure } from "../etape/lancement/generer.js";

/**
 * L'état d'un arbre à élimination, recalculé par le moteur à partir des résultats (ADR-003).
 *
 * Fonction pure. Elle ne fait que traduire : les matchs de la base se retrouvent dans l'arbre du
 * moteur par `Match.ordre`, qui est l'`order` du moteur, et les résultats sont indexés par
 * identifiant d'inscription, le participant du moteur. Qui joue quel match, et qui passe, c'est
 * le moteur qui le dit : rien n'est recalculé ici.
 */

export type StructureArbre = Extract<
  Structure,
  { format: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION" }
>;

export const estArbre = (structure: Structure): structure is StructureArbre =>
  structure.format === "SINGLE_ELIMINATION" || structure.format === "DOUBLE_ELIMINATION";

/** Un match terminé : `ordre` le désigne, `victoires` donne les manches gagnées par chaque inscription. */
export interface MatchTermine {
  ordre: number;
  victoires: Readonly<Record<string, number>>;
}

export interface EtatMatchArbre {
  /** Qui joue, d'après le moteur : le vainqueur ou le perdant d'un match amont, quand il est connu. */
  participants: readonly [string | null, string | null];
  /** `NOT_NEEDED` : le reset de la grande finale, quand son vainqueur n'a pas à rejouer. */
  statut: "WAITING" | "READY" | "COMPLETED" | "BYE" | "NOT_NEEDED";
}

export interface EtatArbre {
  /** L'état de chaque match du moteur, par `Match.ordre`. Les exempts y figurent, sans ligne en base. */
  matchs: ReadonlyMap<number, EtatMatchArbre>;
  /** Vrai quand l'arbre est entièrement joué. */
  termine: boolean;
}

export interface ErreurEtat {
  code: string;
  message: string;
  /** `Match.ordre` du match en cause, quand l'erreur vient d'un résultat. */
  ordre?: number;
}

const MESSAGES: Record<string, string> = {
  RESULT_MISMATCH:
    "ce résultat ne correspond plus aux participants du match : un résultat en amont a changé le vainqueur",
  MATCH_NOT_READY: "ce match a un résultat alors que ses participants ne sont pas encore connus",
  INVALID_RESULT: "ce résultat n'est pas valide (égalité en élimination)",
  BYE_MATCH: "ce match est un exempt, il ne se joue pas",
  RESET_NOT_NEEDED:
    "le reset de la grande finale n'a pas lieu d'être : son vainqueur ne l'a pas perdue",
  UNKNOWN_MATCH: "ce match n'existe pas dans l'arbre",
};

export type ResultatEtat = { ok: true; valeur: EtatArbre } | { ok: false; erreur: ErreurEtat };

export function calculerEtatArbre(
  structure: StructureArbre,
  termines: readonly MatchTermine[],
): ResultatEtat {
  const { arbre } = structure;
  const idParOrdre = new Map(arbre.matches.map((match) => [match.order, match.id]));
  const ordreParId = new Map(arbre.matches.map((match) => [match.id, match.order]));

  const resultats: Record<string, EliminationResult> = {};
  for (const match of termines) {
    const id = idParOrdre.get(match.ordre);
    if (id === undefined) {
      return {
        ok: false,
        erreur: {
          code: "UNKNOWN_MATCH",
          message: `Le match d'ordre ${match.ordre} n'existe pas dans l'arbre : la base et le moteur ne sont plus d'accord`,
          ordre: match.ordre,
        },
      };
    }
    resultats[id] = { type: "PLAYED", games: match.victoires };
  }

  const etat =
    structure.format === "SINGLE_ELIMINATION"
      ? computeSingleEliminationState(structure.arbre, resultats)
      : computeDoubleEliminationState(structure.arbre, resultats);

  if (!etat.ok) {
    const ordre = ordreParId.get(etat.error.matchId);
    return {
      ok: false,
      erreur: {
        code: etat.error.code,
        message: `Match d'ordre ${ordre ?? "?"} : ${MESSAGES[etat.error.code] ?? etat.error.code}`,
        ...(ordre !== undefined && { ordre }),
      },
    };
  }

  const matchs = new Map<number, EtatMatchArbre>();
  for (const match of etat.value.matches) {
    const ordre = ordreParId.get(match.id);
    if (ordre === undefined) continue;
    matchs.set(ordre, { participants: match.participants, statut: match.status });
  }
  return { ok: true, valeur: { matchs, termine: etat.value.completed } };
}
