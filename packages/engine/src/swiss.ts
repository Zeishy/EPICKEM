import { err, ok, type Result } from "@epickem/shared";
import type { ParticipantId, SeededParticipant } from "./seeding.ts";
import {
  rankParticipants,
  type MatchRecord,
  type MatchScoring,
  type RankingError,
  type Standing,
  type TiebreakCriterion,
} from "./tiebreak.ts";

/**
 * Ronde suisse : à chaque ronde, les participants sont appariés selon leur score, sans
 * rematch, avec au plus un exempt par participant.
 *
 * Les rondes sont générées une par une : la ronde r dépend des résultats des rondes
 * précédentes. Une ronde générée ne change plus (l'API la stocke) ; le classement, lui, est
 * toujours recalculé depuis les résultats (ADR-003).
 */

/** Identifiant stable d'un match : `R2-M3` (ronde 2, 3e table). */
export type SwissMatchId = string;

export interface SwissMatch {
  readonly id: SwissMatchId;
  /** Ronde : `Match.tour`. */
  readonly round: number;
  /** Position dans l'étape, de 1 au nombre de matchs : `Match.ordre`. */
  readonly order: number;
  /** Le mieux classé avant la ronde (slot 0), puis son adversaire (slot 1). */
  readonly participants: readonly [ParticipantId, ParticipantId];
}

export interface SwissRound {
  readonly round: number;
  /** Matchs de la ronde, de la 1re table (les mieux classés) à la dernière. */
  readonly matches: readonly SwissMatch[];
  /** Participant exempt de la ronde, quand le nombre de participants est impair. */
  readonly bye: ParticipantId | null;
}

/**
 * Résultat d'un match.
 *
 * - `PLAYED` : manches gagnées par chacun ; une égalité est un match nul.
 * - `FORFEIT` : le participant nommé déclare forfait (ou est disqualifié). Il est compté
 *   comme une défaite 0-1 en manches.
 */
export type SwissResult =
  | { readonly type: "PLAYED"; readonly games: Readonly<Record<ParticipantId, number>> }
  | { readonly type: "FORFEIT"; readonly forfeitedBy: ParticipantId };

export interface SwissOptions {
  /** Nombre de rondes. Par défaut ⌈log2 N⌉, au plus N - 1 (N pair) ou N (N impair). */
  readonly rounds?: number;
  /** Barème d'un match : points pour une victoire, un nul, une défaite. */
  readonly scoring: MatchScoring;
  /** Points d'un exempt. Par défaut, ceux d'une victoire. */
  readonly byePoints?: number;
  /** Critères de départage, dans l'ordre (voir `rankParticipants`). `BUCHHOLZ` est l'usage. */
  readonly tiebreakers: readonly TiebreakCriterion[];
}

export interface SwissInput {
  /** Participants seedés (voir `seedParticipants`), de 1 à N. */
  readonly participants: readonly SeededParticipant[];
  /** Rondes déjà générées, dans l'ordre. */
  readonly rounds: readonly SwissRound[];
  /** Résultats saisis, par `id` de match. */
  readonly results: Readonly<Record<SwissMatchId, SwissResult>>;
  readonly options: SwissOptions;
}

export interface SwissStanding extends Standing {
  readonly played: number;
  readonly wins: number;
  readonly draws: number;
  readonly losses: number;
  /** Nombre d'exempts reçus : 0 ou 1. */
  readonly byes: number;
  /** Adversaires rencontrés, dans l'ordre des rondes. */
  readonly opponents: readonly ParticipantId[];
}

export interface SwissStandings {
  /** Classement : points (exempts compris), puis critères de départage. */
  readonly standings: readonly SwissStanding[];
  /** Nombre total de rondes prévues. */
  readonly totalRounds: number;
  /** Nombre de rondes générées dont tous les matchs ont un résultat. */
  readonly roundsCompleted: number;
  /** Vrai quand toutes les rondes prévues sont générées et jouées. */
  readonly completed: boolean;
}

export type SwissErrorCode =
  | "NOT_ENOUGH_PARTICIPANTS"
  | "DUPLICATE_PARTICIPANT"
  | "INVALID_SEEDS"
  /** Nombre de rondes non entier, inférieur à 1, ou trop grand pour éviter les rematchs. */
  | "INVALID_ROUND_COUNT"
  /** Rondes mal numérotées, participant inconnu, ou présent deux fois dans une ronde. */
  | "INVALID_ROUNDS"
  /** Un résultat vise un match qui n'existe pas. */
  | "UNKNOWN_MATCH"
  /** Les participants du résultat ne sont pas ceux du match. */
  | "RESULT_MISMATCH"
  /** Manches négatives ou non entières. */
  | "INVALID_RESULT"
  /** La ronde suivante ne peut être appariée qu'une fois tous les résultats saisis. */
  | "ROUND_NOT_COMPLETE"
  /** Toutes les rondes prévues sont déjà générées. */
  | "SWISS_COMPLETE"
  /** Aucun appariement sans rematch (ou sans second exempt) n'existe pour cette ronde. */
  | "NO_VALID_PAIRING"
  | RankingError;

export interface SwissError {
  readonly code: SwissErrorCode;
  /** Le match fautif, quand l'erreur vient d'un résultat. */
  readonly matchId?: SwissMatchId;
}

/** Nombre de rondes par défaut : ⌈log2 N⌉, assez pour qu'il ne reste qu'un invaincu. */
export function defaultSwissRounds(participants: number): number {
  return Math.max(1, Math.ceil(Math.log2(participants)));
}

/** Plus grand nombre de rondes possible sans rematch : N - 1 (N pair) ou N (N impair). */
export function maxSwissRounds(participants: number): number {
  return participants % 2 === 0 ? participants - 1 : participants;
}

/** Classe les participants d'une ronde suisse à partir des rondes générées et des résultats. */
export function rankSwiss(input: SwissInput): Result<SwissStandings, SwissError> {
  const checked = check(input);
  if (!checked.ok) return checked;
  const { totalRounds, seeds, ids } = checked.value;
  const { rounds, results, options } = input;
  const byePoints = options.byePoints ?? options.scoring.win;

  const lines = new Map(
    ids.map((id) => [
      id,
      { played: 0, wins: 0, draws: 0, losses: 0, byes: 0, opponents: [] as ParticipantId[] },
    ]),
  );
  const points: Record<ParticipantId, number> = Object.fromEntries(ids.map((id) => [id, 0]));
  const records: MatchRecord[] = [];
  let roundsCompleted = 0;

  for (const round of rounds) {
    let complete = true;
    if (round.bye !== null) {
      const line = lines.get(round.bye);
      if (line !== undefined) line.byes++;
      points[round.bye] = (points[round.bye] ?? 0) + byePoints;
    }
    for (const match of round.matches) {
      const [a, b] = match.participants;
      lines.get(a)?.opponents.push(b);
      lines.get(b)?.opponents.push(a);
      const result = results[match.id];
      if (result === undefined) {
        complete = false;
        continue;
      }
      const record = toRecord(match, result);
      if (!record.ok) return err({ code: record.error, matchId: match.id });
      records.push(record.value);

      const [ga, gb] = record.value.games;
      for (const [id, own, other] of [
        [a, ga, gb],
        [b, gb, ga],
      ] as const) {
        const line = lines.get(id);
        if (line === undefined) continue;
        line.played++;
        if (own > other) {
          line.wins++;
          points[id] = (points[id] ?? 0) + options.scoring.win;
        } else if (own === other) {
          line.draws++;
          points[id] = (points[id] ?? 0) + options.scoring.draw;
        } else {
          line.losses++;
          points[id] = (points[id] ?? 0) + options.scoring.loss;
        }
      }
    }
    if (complete) roundsCompleted++;
  }

  const ranked = rankParticipants({
    participants: ids,
    points,
    matches: records,
    tiebreakers: options.tiebreakers,
    scoring: options.scoring,
    seeds,
  });
  if (!ranked.ok) return err({ code: ranked.error });

  return ok({
    standings: ranked.value.map((standing) => {
      const line = lines.get(standing.participantId);
      return {
        ...standing,
        played: line?.played ?? 0,
        wins: line?.wins ?? 0,
        draws: line?.draws ?? 0,
        losses: line?.losses ?? 0,
        byes: line?.byes ?? 0,
        opponents: line?.opponents ?? [],
      };
    }),
    totalRounds,
    roundsCompleted,
    completed: roundsCompleted === totalRounds && rounds.length === totalRounds,
  });
}

/**
 * Apparie la ronde suivante, une fois tous les résultats des rondes précédentes saisis.
 *
 * 1. Les participants sont rangés selon le classement actuel (points, puis départage, puis
 *    seed). Avant la 1re ronde, c'est l'ordre des seeds.
 * 2. Nombre impair : l'exempt est le moins bien classé qui n'a pas encore été exempt.
 * 3. Le mieux classé encore libre est apparié en priorité dans son groupe de score, à la
 *    moitié du groupe (1er contre 5e sur 8, comme le système hollandais), puis vers le bas
 *    du groupe, puis vers le haut, puis dans les groupes suivants. Un rematch est interdit :
 *    si un choix bloque la suite, le moteur revient en arrière et essaie le suivant.
 */
export function pairSwissRound(input: SwissInput): Result<SwissRound, SwissError> {
  const ranked = rankSwiss(input);
  if (!ranked.ok) return ranked;
  const { standings, totalRounds } = ranked.value;
  const { rounds, results } = input;

  if (rounds.length >= totalRounds) return err({ code: "SWISS_COMPLETE" });
  for (const round of rounds) {
    for (const match of round.matches) {
      if (results[match.id] === undefined) {
        return err({ code: "ROUND_NOT_COMPLETE", matchId: match.id });
      }
    }
  }

  const played = new Map<ParticipantId, Set<ParticipantId>>();
  for (const { participantId, opponents } of standings) {
    played.set(participantId, new Set(opponents));
  }
  const hadBye = new Set(rounds.flatMap((r) => (r.bye === null ? [] : [r.bye])));
  const order = standings.map((s) => s.participantId);
  const pointsOf = new Map(standings.map((s) => [s.participantId, s.points]));

  const pairing = pairAll(order, pointsOf, played, hadBye);
  if (pairing === null) return err({ code: "NO_VALID_PAIRING" });

  const round = rounds.length + 1;
  const previous = rounds.reduce((total, r) => total + r.matches.length, 0);
  return ok({
    round,
    bye: pairing.bye,
    matches: pairing.pairs.map((participants, i) => ({
      id: `R${round}-M${i + 1}`,
      round,
      order: previous + i + 1,
      participants,
    })),
  });
}

interface Pairing {
  readonly pairs: [ParticipantId, ParticipantId][];
  readonly bye: ParticipantId | null;
}

/** Recherche avec retour arrière : au plus `budget` essais, au-delà la ronde est refusée. */
function pairAll(
  order: readonly ParticipantId[],
  pointsOf: ReadonlyMap<ParticipantId, number>,
  played: ReadonlyMap<ParticipantId, ReadonlySet<ParticipantId>>,
  hadBye: ReadonlySet<ParticipantId>,
): Pairing | null {
  let budget = 200_000;

  const pairRest = (free: readonly ParticipantId[]): [ParticipantId, ParticipantId][] | null => {
    if (free.length === 0) return [];
    const [top, ...others] = free as [ParticipantId, ...ParticipantId[]];
    for (const opponent of candidates(top, others, pointsOf)) {
      if (--budget < 0) return null;
      if (played.get(top)?.has(opponent) === true) continue;
      const rest = pairRest(others.filter((id) => id !== opponent));
      if (rest !== null) return [[top, opponent], ...rest];
    }
    return null;
  };

  if (order.length % 2 === 0) {
    const pairs = pairRest(order);
    return pairs === null ? null : { pairs, bye: null };
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const bye = order[i];
    if (bye === undefined || hadBye.has(bye)) continue;
    const pairs = pairRest(order.filter((id) => id !== bye));
    if (pairs !== null) return { pairs, bye };
    if (budget < 0) return null;
  }
  return null;
}

/**
 * Ordre de préférence des adversaires du mieux classé encore libre (`top`) : dans son groupe
 * de score, le haut de la moitié inférieure, puis la suite du groupe vers le bas, puis vers le
 * haut ; ensuite les groupes de score suivants, dans l'ordre du classement.
 */
function candidates(
  top: ParticipantId,
  others: readonly ParticipantId[],
  pointsOf: ReadonlyMap<ParticipantId, number>,
): ParticipantId[] {
  const score = pointsOf.get(top);
  const group = others.filter((id) => pointsOf.get(id) === score);
  const below = others.filter((id) => pointsOf.get(id) !== score);
  const half = Math.floor((group.length + 1) / 2) - 1;
  const lower = group.slice(Math.max(half, 0));
  const upper = group.slice(0, Math.max(half, 0)).reverse();
  return [...lower, ...upper, ...below];
}

function check(
  input: SwissInput,
): Result<
  { totalRounds: number; seeds: Record<ParticipantId, number>; ids: ParticipantId[] },
  SwissError
> {
  const { participants, rounds, results, options } = input;
  if (participants.length < 2) return err({ code: "NOT_ENOUGH_PARTICIPANTS" });
  if (new Set(participants.map((p) => p.participantId)).size !== participants.length) {
    return err({ code: "DUPLICATE_PARTICIPANT" });
  }
  const seedSet = new Set(participants.map((p) => p.seed));
  const seedsValid =
    seedSet.size === participants.length &&
    participants.every(
      (p) => Number.isInteger(p.seed) && p.seed >= 1 && p.seed <= participants.length,
    );
  if (!seedsValid) return err({ code: "INVALID_SEEDS" });

  const totalRounds = options.rounds ?? defaultSwissRounds(participants.length);
  if (
    !Number.isInteger(totalRounds) ||
    totalRounds < 1 ||
    totalRounds > maxSwissRounds(participants.length)
  ) {
    return err({ code: "INVALID_ROUND_COUNT" });
  }

  const sorted = [...participants].sort((a, b) => a.seed - b.seed);
  const ids = sorted.map((p) => p.participantId);
  const known = new Set(ids);
  const matchIds = new Set<SwissMatchId>();
  if (rounds.length > totalRounds) return err({ code: "INVALID_ROUNDS" });
  for (const [i, round] of rounds.entries()) {
    if (round.round !== i + 1) return err({ code: "INVALID_ROUNDS" });
    const present = [
      ...round.matches.flatMap((m) => m.participants),
      ...(round.bye === null ? [] : [round.bye]),
    ];
    if (present.some((id) => !known.has(id)) || new Set(present).size !== present.length) {
      return err({ code: "INVALID_ROUNDS" });
    }
    for (const match of round.matches) matchIds.add(match.id);
  }
  for (const matchId of Object.keys(results)) {
    if (!matchIds.has(matchId)) return err({ code: "UNKNOWN_MATCH", matchId });
  }

  return ok({
    totalRounds,
    seeds: Object.fromEntries(sorted.map((p) => [p.participantId, p.seed])),
    ids,
  });
}

function toRecord(
  match: SwissMatch,
  result: SwissResult,
): Result<MatchRecord, "RESULT_MISMATCH" | "INVALID_RESULT"> {
  const [a, b] = match.participants;
  if (result.type === "FORFEIT") {
    if (result.forfeitedBy === a) return ok({ participants: [a, b], games: [0, 1] });
    if (result.forfeitedBy === b) return ok({ participants: [a, b], games: [1, 0] });
    return err("RESULT_MISMATCH");
  }
  const ids = Object.keys(result.games);
  if (ids.length !== 2 || !ids.includes(a) || !ids.includes(b)) return err("RESULT_MISMATCH");
  const games = [result.games[a] ?? -1, result.games[b] ?? -1] as const;
  if (!games.every((g) => Number.isInteger(g) && g >= 0)) return err("INVALID_RESULT");
  return ok({ participants: [a, b], games });
}
