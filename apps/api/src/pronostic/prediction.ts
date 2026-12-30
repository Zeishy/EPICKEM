import { MatchStatut, TournoiFormat } from "@prisma/client";
import type { Prisma } from "@prisma/client";

/**
 * Règles d'un pronostic de match, sans accès à la base.
 */

/** Une prédiction : le vainqueur (`null` : match nul) et, si donné, les manches de chacun. */
export interface Prediction {
  gagnantId: string | null;
  score: Readonly<Record<string, number>> | null;
}

export interface MatchAPredire {
  format: TournoiFormat;
  bestOf: number;
  /** ID des deux `MatchParticipant`. */
  participants: readonly [string, string];
}

/** Un nul n'existe que là où personne n'a besoin de passer au tour suivant. */
const FORMATS_AVEC_NUL: readonly TournoiFormat[] = [TournoiFormat.GROUP_STAGE, TournoiFormat.SWISS];

/** Renvoie la raison pour laquelle la prédiction est impossible sur ce match, ou `null`. */
export function verifierPrediction(
  { gagnantId, score }: Prediction,
  { format, bestOf, participants }: MatchAPredire,
): { champ: "gagnantPredictionId" | "score"; message: string } | null {
  const nulPossible = FORMATS_AVEC_NUL.includes(format);

  if (gagnantId === null && !nulPossible) {
    return {
      champ: "gagnantPredictionId",
      message: "Un match à élimination ne peut pas finir sur un nul : choisissez un vainqueur",
    };
  }
  if (gagnantId !== null && !participants.includes(gagnantId)) {
    return {
      champ: "gagnantPredictionId",
      message: "Le vainqueur prédit n'est pas un participant du match",
    };
  }
  if (score === null) return null;

  const refus = (message: string) => ({ champ: "score" as const, message });
  const [a, b] = participants.map((id) => score[id]);
  if (a === undefined || b === undefined || Object.keys(score).length !== 2) {
    return refus("Le score doit porter sur les deux participants du match");
  }

  if (gagnantId === null ? a !== b : (score[gagnantId] ?? 0) !== Math.max(a, b) || a === b) {
    return refus("Le score ne correspond pas au vainqueur prédit");
  }

  // Un match s'arrête à la majorité : on ne la dépasse pas, et on ne joue pas plus de `bestOf`
  // manches. En poules et en ronde suisse, des manches nulles peuvent clore un match avant qu'un
  // participant n'atteigne la majorité (1-0 ou 1-1 en BO3).
  const majorite = Math.ceil(bestOf / 2);
  const plusHaut = Math.max(a, b);
  if (plusHaut > majorite || a + b > bestOf || (!nulPossible && plusHaut < majorite)) {
    return refus(
      `Ce score n'est pas possible en BO${bestOf} : il faut ${majorite} manche(s) pour gagner`,
    );
  }
  return null;
}

/**
 * Un match accepte des pronostics tant qu'il n'a pas commencé, à l'horloge du serveur. Un match
 * sans horaire (la planification arrive avec #35) reste ouvert jusqu'à ce qu'il passe `LIVE`.
 */
export function accepteLesPronostics(
  match: { statut: MatchStatut; commenceAt: Date | null },
  maintenant: Date,
): boolean {
  return (
    match.statut === MatchStatut.SCHEDULED &&
    (match.commenceAt === null || match.commenceAt > maintenant)
  );
}

/** La même règle que `accepteLesPronostics`, comme filtre de base de données. */
export const matchOuvert = (maintenant: Date) =>
  ({
    statut: MatchStatut.SCHEDULED,
    OR: [{ commenceAt: null }, { commenceAt: { gt: maintenant } }],
  }) satisfies Prisma.MatchWhereInput;
