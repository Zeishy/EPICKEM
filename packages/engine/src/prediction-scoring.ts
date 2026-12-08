import { err, ok, type Result } from "@epickem/shared";
import type { ParticipantId } from "./seeding.ts";

/**
 * Barème des pronostics : `points = g(pronostics, résultats, barème)` (ADR-003).
 *
 * Fonction pure et idempotente : relancée avec les mêmes entrées, elle donne les mêmes points.
 * Une correction de résultat se traite en relançant le calcul ; `diffPredictionScores` donne
 * alors les pronostics dont les points ont changé, à écrire en base et dans l'historique.
 *
 * Le calcul couvre les pronostics match par match (#42) et ceux d'un arbre complet (#43) :
 * dans ce dernier cas, l'API résout d'abord, pour chaque match, le vainqueur que le spectateur
 * a choisi en propageant ses propres choix ; ce vainqueur peut ne pas être dans le match réel.
 */

export type PredictionId = string;
export type PredictorId = string;
export type PredictionMatchId = string;

/**
 * Points selon le tour : un nombre (le même à chaque tour) ou une liste dont l'élément i
 * vaut pour le tour i + 1. Au-delà de la liste, la dernière valeur s'applique.
 */
export type PointsByRound = number | readonly number[];

export interface PredictionScoring {
  /** Points pour le bon vainqueur (ou le bon match nul). */
  readonly winner: PointsByRound;
  /** Bonus, en plus, pour le score exact en manches. */
  readonly exactScore: PointsByRound;
  /**
   * Match décidé par forfait : `COUNT` (par défaut) donne les points du vainqueur, sans bonus
   * de score possible ; `CANCEL` annule les pronostics de ce match.
   */
  readonly forfeit?: "COUNT" | "CANCEL";
}

/** Barème par défaut : les points doublent à chaque tour, le bonus vaut la moitié. */
export const DEFAULT_PREDICTION_SCORING: PredictionScoring = {
  winner: [10, 20, 40, 80, 160, 320],
  exactScore: [5, 10, 20, 40, 80, 160],
  forfeit: "COUNT",
};

export interface MatchPrediction {
  /** `Pronostic.id`. */
  readonly id: PredictionId;
  /** `Pronostic.utilisateurId`. */
  readonly predictorId: PredictorId;
  readonly matchId: PredictionMatchId;
  /** Vainqueur prédit (`placement` 1) ; `null` : match nul prédit (poules, ronde suisse). */
  readonly winner: ParticipantId | null;
  /** Score prédit en manches (`PronosticParticipant.score`), facultatif. */
  readonly games?: Readonly<Record<ParticipantId, number>>;
}

/** Résultat d'un match, sous la même forme que pour les formats du moteur. */
export type PredictionMatchResult =
  | { readonly type: "PLAYED"; readonly games: Readonly<Record<ParticipantId, number>> }
  | { readonly type: "FORFEIT"; readonly forfeitedBy: ParticipantId };

export interface MatchOutcome {
  readonly matchId: PredictionMatchId;
  /** Tour qui fixe les points, à partir de 1. */
  readonly round: number;
  readonly participants: readonly [ParticipantId, ParticipantId];
  /** `null` : pas encore de résultat, les pronostics restent en attente. */
  readonly result: PredictionMatchResult | null;
}

/** `PENDING` : pas encore de résultat ; `SCORED` et `CANCELED` : `PronosticStatut`. */
export type PredictionStatus = "PENDING" | "SCORED" | "CANCELED";

export interface PredictionScore {
  readonly predictionId: PredictionId;
  readonly predictorId: PredictorId;
  readonly matchId: PredictionMatchId;
  readonly status: PredictionStatus;
  /** `Pronostic.pointsObtenus` ; 0 tant que le pronostic n'est pas évalué. */
  readonly points: number;
  readonly winnerCorrect: boolean;
  readonly exactScore: boolean;
}

export interface PredictorTotal {
  readonly predictorId: PredictorId;
  readonly points: number;
  /** Pronostics évalués (`SCORED`). */
  readonly scored: number;
  readonly correctWinners: number;
  readonly exactScores: number;
}

export interface PredictionScores {
  /** Un score par pronostic, dans l'ordre des pronostics reçus. */
  readonly predictions: readonly PredictionScore[];
  /** Un total par pronostiqueur, par points décroissants puis par identifiant. */
  readonly totals: readonly PredictorTotal[];
}

export type PredictionScoringErrorCode =
  /** Barème vide, négatif ou non entier. */
  | "INVALID_SCORING"
  /** Deux résultats pour le même match. */
  | "DUPLICATE_OUTCOME"
  /** Tour invalide, participants identiques, ou résultat qui ne correspond pas au match. */
  | "INVALID_OUTCOME"
  /** Deux pronostics avec le même identifiant, ou du même pronostiqueur sur le même match. */
  | "DUPLICATE_PREDICTION"
  /** Score prédit mal formé, ou incohérent avec le vainqueur prédit. */
  | "INVALID_PREDICTION";

export interface PredictionScoringError {
  readonly code: PredictionScoringErrorCode;
  readonly matchId?: PredictionMatchId;
  readonly predictionId?: PredictionId;
}

/** Points d'un barème pour un tour donné. */
export function pointsForRound(points: PointsByRound, round: number): number {
  if (typeof points === "number") return points;
  return points[Math.min(round, points.length) - 1] ?? 0;
}

/** Calcule les points de chaque pronostic et le total de chaque pronostiqueur. */
export function scorePredictions(
  predictions: readonly MatchPrediction[],
  outcomes: readonly MatchOutcome[],
  scoring: PredictionScoring = DEFAULT_PREDICTION_SCORING,
): Result<PredictionScores, PredictionScoringError> {
  if (!validPoints(scoring.winner) || !validPoints(scoring.exactScore)) {
    return err({ code: "INVALID_SCORING" });
  }

  const outcomeById = new Map<PredictionMatchId, MatchOutcome>();
  for (const outcome of outcomes) {
    if (outcomeById.has(outcome.matchId)) {
      return err({ code: "DUPLICATE_OUTCOME", matchId: outcome.matchId });
    }
    if (!validOutcome(outcome)) return err({ code: "INVALID_OUTCOME", matchId: outcome.matchId });
    outcomeById.set(outcome.matchId, outcome);
  }

  const ids = new Set<PredictionId>();
  const pairs = new Set<string>();
  for (const prediction of predictions) {
    const pair = JSON.stringify([prediction.predictorId, prediction.matchId]);
    if (ids.has(prediction.id) || pairs.has(pair)) {
      return err({ code: "DUPLICATE_PREDICTION", predictionId: prediction.id });
    }
    ids.add(prediction.id);
    pairs.add(pair);
    if (!validPrediction(prediction)) {
      return err({ code: "INVALID_PREDICTION", predictionId: prediction.id });
    }
  }

  const scores = predictions.map((prediction) =>
    scoreOne(prediction, outcomeById.get(prediction.matchId), scoring),
  );
  return ok({ predictions: scores, totals: totalsOf(scores) });
}

export interface PredictionScoreChange {
  readonly predictionId: PredictionId;
  readonly predictorId: PredictorId;
  readonly matchId: PredictionMatchId;
  /** `null` : pronostic absent du calcul précédent. */
  readonly previous: { readonly status: PredictionStatus; readonly points: number } | null;
  readonly current: { readonly status: PredictionStatus; readonly points: number };
}

/**
 * Pronostics dont le statut ou les points changent entre deux calculs, dans l'ordre du calcul
 * courant : ce qu'il faut réécrire en base et consigner dans l'historique des points.
 */
export function diffPredictionScores(
  previous: readonly PredictionScore[],
  current: readonly PredictionScore[],
): PredictionScoreChange[] {
  const before = new Map(previous.map((score) => [score.predictionId, score]));
  const changes: PredictionScoreChange[] = [];
  for (const score of current) {
    const old = before.get(score.predictionId);
    if (old?.status === score.status && old.points === score.points) continue;
    changes.push({
      predictionId: score.predictionId,
      predictorId: score.predictorId,
      matchId: score.matchId,
      previous: old ? { status: old.status, points: old.points } : null,
      current: { status: score.status, points: score.points },
    });
  }
  return changes;
}

function scoreOne(
  prediction: MatchPrediction,
  outcome: MatchOutcome | undefined,
  scoring: PredictionScoring,
): PredictionScore {
  const base = {
    predictionId: prediction.id,
    predictorId: prediction.predictorId,
    matchId: prediction.matchId,
  };
  const result = outcome?.result;
  if (!outcome || !result) {
    return { ...base, status: "PENDING", points: 0, winnerCorrect: false, exactScore: false };
  }
  if (result.type === "FORFEIT" && (scoring.forfeit ?? "COUNT") === "CANCEL") {
    return { ...base, status: "CANCELED", points: 0, winnerCorrect: false, exactScore: false };
  }

  const winnerCorrect = prediction.winner === actualWinner(outcome.participants, result);
  const exactScore =
    winnerCorrect &&
    result.type === "PLAYED" &&
    prediction.games !== undefined &&
    sameGames(prediction.games, result.games);
  const points =
    (winnerCorrect ? pointsForRound(scoring.winner, outcome.round) : 0) +
    (exactScore ? pointsForRound(scoring.exactScore, outcome.round) : 0);
  return { ...base, status: "SCORED", points, winnerCorrect, exactScore };
}

/** Vainqueur réel ; `null` pour un match nul. */
function actualWinner(
  participants: readonly [ParticipantId, ParticipantId],
  result: PredictionMatchResult,
): ParticipantId | null {
  const [a, b] = participants;
  if (result.type === "FORFEIT") return result.forfeitedBy === a ? b : a;
  const gamesA = result.games[a] ?? 0;
  const gamesB = result.games[b] ?? 0;
  if (gamesA === gamesB) return null;
  return gamesA > gamesB ? a : b;
}

function sameGames(
  predicted: Readonly<Record<ParticipantId, number>>,
  actual: Readonly<Record<ParticipantId, number>>,
): boolean {
  const keys = Object.keys(actual);
  return (
    Object.keys(predicted).length === keys.length &&
    keys.every((id) => Object.hasOwn(predicted, id) && predicted[id] === actual[id])
  );
}

function totalsOf(scores: readonly PredictionScore[]): PredictorTotal[] {
  const totals = new Map<
    PredictorId,
    { points: number; scored: number; correctWinners: number; exactScores: number }
  >();
  for (const score of scores) {
    const total = totals.get(score.predictorId) ?? {
      points: 0,
      scored: 0,
      correctWinners: 0,
      exactScores: 0,
    };
    total.points += score.points;
    if (score.status === "SCORED") total.scored += 1;
    if (score.winnerCorrect) total.correctWinners += 1;
    if (score.exactScore) total.exactScores += 1;
    totals.set(score.predictorId, total);
  }
  return [...totals]
    .map(([predictorId, total]) => ({ predictorId, ...total }))
    .sort((x, y) => {
      if (y.points !== x.points) return y.points - x.points;
      if (x.predictorId === y.predictorId) return 0;
      return x.predictorId < y.predictorId ? -1 : 1;
    });
}

function isGameCount(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function validPoints(points: PointsByRound): boolean {
  const values = typeof points === "number" ? [points] : points;
  return values.length > 0 && values.every(isGameCount);
}

function validOutcome(outcome: MatchOutcome): boolean {
  const [a, b] = outcome.participants;
  if (!Number.isInteger(outcome.round) || outcome.round < 1 || a === b) return false;
  const result = outcome.result;
  if (result === null) return true;
  if (result.type === "FORFEIT") return result.forfeitedBy === a || result.forfeitedBy === b;
  const keys = Object.keys(result.games);
  return (
    keys.length === 2 &&
    Object.hasOwn(result.games, a) &&
    Object.hasOwn(result.games, b) &&
    isGameCount(result.games[a]) &&
    isGameCount(result.games[b])
  );
}

function validPrediction(prediction: MatchPrediction): boolean {
  const { winner, games } = prediction;
  if (games === undefined) return true;
  const entries = Object.entries(games);
  if (entries.length !== 2 || !entries.every(([, count]) => isGameCount(count))) return false;
  const [[firstId, first], [secondId, second]] = entries as [
    [ParticipantId, number],
    [ParticipantId, number],
  ];
  if (winner === null) return first === second;
  if (winner === firstId) return first > second;
  if (winner === secondId) return second > first;
  return false;
}
