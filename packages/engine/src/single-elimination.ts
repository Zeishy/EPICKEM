import { err, ok, type Result } from "@epickem/shared";
import { bracketSize } from "./bracket.ts";
import type { ParticipantId, SeededParticipant } from "./seeding.ts";

/**
 * Élimination simple : génération de l'arbre, puis état calculé à partir des résultats.
 *
 * Conformément à l'ADR-003, l'arbre généré ne change plus. L'état (qui joue quel match, qui
 * est qualifié, le classement final) est recalculé à chaque fois depuis les résultats : une
 * correction de résultat se répercute d'elle-même sur la suite de l'arbre.
 */

/** Identifiant d'un match de l'arbre, stable : `R1-M1` (tour 1, 1er match), `P3` (petite finale). */
export type EliminationMatchId = string;

/** Index d'un slot dans un match : 0 en haut, 1 en bas. */
export type SlotIndex = 0 | 1;

/** Ce qui occupe un slot à la génération. */
export type BracketSlot =
  | { readonly type: "SEED"; readonly seed: number; readonly participantId: ParticipantId }
  | { readonly type: "BYE" }
  | { readonly type: "WINNER_OF"; readonly matchId: EliminationMatchId }
  | { readonly type: "LOSER_OF"; readonly matchId: EliminationMatchId };

/** Match et slot où part un participant : `Match.matchSuivantVainqueur` et `slotSuivantVainqueur`. */
export interface BracketLink {
  readonly matchId: EliminationMatchId;
  readonly slot: SlotIndex;
}

export interface EliminationMatch {
  readonly id: EliminationMatchId;
  /** Tour, de 1 (premier tour) à `rounds` (finale et petite finale) : `Match.tour`. */
  readonly round: number;
  /** Position dans l'étape, de 1 au nombre de matchs, dans l'ordre de jeu : `Match.ordre`. */
  readonly order: number;
  readonly kind: "MATCH" | "FINAL" | "THIRD_PLACE";
  readonly slots: readonly [BracketSlot, BracketSlot];
  /** Exempt : un seul participant, qualifié d'office. Le match n'est pas joué. */
  readonly bye: boolean;
  readonly winnerTo: BracketLink | null;
  /** Seulement pour les demi-finales, quand il y a une petite finale. */
  readonly loserTo: BracketLink | null;
}

export interface SingleEliminationBracket {
  /** Places du tableau, puissance de 2. */
  readonly size: number;
  /** Nombre d'exempts au premier tour, attribués aux meilleurs seeds. */
  readonly byes: number;
  readonly rounds: number;
  /** Tous les matchs, triés par `order`. */
  readonly matches: readonly EliminationMatch[];
  readonly finalId: EliminationMatchId;
  readonly thirdPlaceId: EliminationMatchId | null;
}

export interface SingleEliminationOptions {
  /** Petite finale entre les perdants des demi-finales. Il faut au moins 4 participants. */
  readonly thirdPlaceMatch?: boolean;
}

export type SingleEliminationError =
  | "NOT_ENOUGH_PARTICIPANTS"
  | "DUPLICATE_PARTICIPANT"
  | "INVALID_SEEDS"
  | "THIRD_PLACE_NEEDS_FOUR_PARTICIPANTS";

/**
 * Ordre des seeds sur les places du tableau, de haut en bas : 1 et 2 ne peuvent se
 * rencontrer qu'en finale, 1 à 4 qu'en demi-finale, et ainsi de suite.
 * Pour 8 places : 1, 8, 4, 5, 2, 7, 3, 6.
 */
export function bracketSeedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const total = order.length * 2 + 1;
    order = order.flatMap((seed) => [seed, total - seed]);
  }
  return order;
}

/**
 * Génère l'arbre d'élimination simple pour des participants déjà seedés (voir
 * `seedParticipants`). Les places au-delà du nombre de participants sont des exempts : ils
 * tombent sur les meilleurs seeds, jamais deux exempts dans le même match.
 */
export function generateSingleElimination(
  participants: readonly SeededParticipant[],
  options: SingleEliminationOptions = {},
): Result<SingleEliminationBracket, SingleEliminationError> {
  const sized = bracketSize(participants.length);
  if (!sized.ok) return err("NOT_ENOUGH_PARTICIPANTS");
  const { size, byes } = sized.value;

  if (new Set(participants.map((p) => p.participantId)).size !== participants.length) {
    return err("DUPLICATE_PARTICIPANT");
  }
  const bySeed = new Map(participants.map((p) => [p.seed, p.participantId]));
  const seedsValid =
    bySeed.size === participants.length &&
    participants.every(
      (p) => Number.isInteger(p.seed) && p.seed >= 1 && p.seed <= participants.length,
    );
  if (!seedsValid) return err("INVALID_SEEDS");

  const thirdPlace = options.thirdPlaceMatch === true;
  if (thirdPlace && participants.length < 4) return err("THIRD_PLACE_NEEDS_FOUR_PARTICIPANTS");

  const rounds = Math.log2(size);
  const id = (round: number, position: number) => `R${round}-M${position}`;
  const finalId = id(rounds, 1);
  const thirdPlaceId = thirdPlace ? "P3" : null;

  const slotFor = (seed: number): BracketSlot => {
    const participantId = bySeed.get(seed);
    return participantId === undefined ? { type: "BYE" } : { type: "SEED", seed, participantId };
  };

  const matches: EliminationMatch[] = [];
  let order = 0;
  const seedOrder = bracketSeedOrder(size);

  for (let round = 1; round <= rounds; round++) {
    const count = size / 2 ** round;
    const isLast = round === rounds;

    // La petite finale se joue avant la finale.
    if (isLast && thirdPlaceId !== null) {
      matches.push({
        id: thirdPlaceId,
        round,
        order: ++order,
        kind: "THIRD_PLACE",
        slots: [
          { type: "LOSER_OF", matchId: id(round - 1, 1) },
          { type: "LOSER_OF", matchId: id(round - 1, 2) },
        ],
        bye: false,
        winnerTo: null,
        loserTo: null,
      });
    }

    for (let position = 1; position <= count; position++) {
      const slots: readonly [BracketSlot, BracketSlot] =
        round === 1
          ? [slotFor(seedOrder[2 * position - 2] ?? 0), slotFor(seedOrder[2 * position - 1] ?? 0)]
          : [
              { type: "WINNER_OF", matchId: id(round - 1, 2 * position - 1) },
              { type: "WINNER_OF", matchId: id(round - 1, 2 * position) },
            ];
      const isSemiFinal = round === rounds - 1;
      matches.push({
        id: id(round, position),
        round,
        order: ++order,
        kind: isLast ? "FINAL" : "MATCH",
        slots,
        bye: slots.some((slot) => slot.type === "BYE"),
        winnerTo: isLast
          ? null
          : { matchId: id(round + 1, Math.ceil(position / 2)), slot: position % 2 === 1 ? 0 : 1 },
        loserTo:
          isSemiFinal && thirdPlaceId !== null
            ? { matchId: thirdPlaceId, slot: position === 1 ? 0 : 1 }
            : null,
      });
    }
  }

  return ok({ size, byes, rounds, matches, finalId, thirdPlaceId });
}

/**
 * Résultat d'un match, tel que l'API le déduit des manches.
 *
 * - `PLAYED` : manches gagnées par chacun des deux participants. Pas de match nul en
 *   élimination : le vainqueur a strictement plus de manches.
 * - `FORFEIT` : le participant nommé déclare forfait (ou est disqualifié), l'autre passe.
 */
export type EliminationResult =
  | { readonly type: "PLAYED"; readonly games: Readonly<Record<ParticipantId, number>> }
  | { readonly type: "FORFEIT"; readonly forfeitedBy: ParticipantId };

export type MatchStatus =
  /** Au moins un participant n'est pas encore connu. */
  | "WAITING"
  /** Les deux participants sont connus, pas encore de résultat. */
  | "READY"
  | "COMPLETED"
  /** Exempt : le seul participant est qualifié d'office. */
  | "BYE";

export interface EliminationMatchState {
  readonly id: EliminationMatchId;
  readonly status: MatchStatus;
  /** Participants connus à ce stade, par slot ; `null` pour un slot pas encore décidé ou un exempt. */
  readonly participants: readonly [ParticipantId | null, ParticipantId | null];
  readonly winner: ParticipantId | null;
  readonly loser: ParticipantId | null;
}

export interface EliminationPlacement {
  readonly participantId: ParticipantId;
  /**
   * Place finale, partagée par tous les éliminés d'un même tour : 1, 2, 3, 3, 5, 5, 5, 5…
   * (3 et 4 avec une petite finale). `null` tant que le participant est en course.
   */
  readonly rank: number | null;
}

export interface SingleEliminationState {
  /** Dans le même ordre que `bracket.matches`. */
  readonly matches: readonly EliminationMatchState[];
  /** Tous les participants, par place puis par seed ; ceux encore en course à la fin. */
  readonly placements: readonly EliminationPlacement[];
  readonly champion: ParticipantId | null;
  /** Vrai quand la finale (et la petite finale s'il y en a une) est jouée. */
  readonly completed: boolean;
}

export type EliminationStateErrorCode =
  /** Un résultat vise un match qui n'existe pas dans l'arbre. */
  | "UNKNOWN_MATCH"
  /** Un résultat vise un exempt, qui ne se joue pas. */
  | "BYE_MATCH"
  /** Un résultat vise un match dont les deux participants ne sont pas encore connus. */
  | "MATCH_NOT_READY"
  /**
   * Les participants du résultat ne sont pas ceux du match. Arrive quand un résultat en amont
   * a été corrigé : ce résultat-ci est à revoir.
   */
  | "RESULT_MISMATCH"
  /** Manches négatives ou non entières, ou égalité. */
  | "INVALID_RESULT";

export interface EliminationStateError {
  readonly code: EliminationStateErrorCode;
  readonly matchId: EliminationMatchId;
}

/**
 * Calcule l'état de l'arbre à partir des résultats : participants de chaque match, vainqueurs
 * qualifiés pour le tour suivant, perdants des demi-finales envoyés en petite finale, places.
 */
export function computeSingleEliminationState(
  bracket: SingleEliminationBracket,
  results: Readonly<Record<EliminationMatchId, EliminationResult>>,
): Result<SingleEliminationState, EliminationStateError> {
  const byId = new Map(bracket.matches.map((m) => [m.id, m]));
  for (const matchId of Object.keys(results)) {
    if (!byId.has(matchId)) return err({ code: "UNKNOWN_MATCH", matchId });
  }

  const states = new Map<EliminationMatchId, EliminationMatchState>();
  const resolve = (slot: BracketSlot): ParticipantId | null => {
    switch (slot.type) {
      case "SEED":
        return slot.participantId;
      case "BYE":
        return null;
      case "WINNER_OF":
        return states.get(slot.matchId)?.winner ?? null;
      case "LOSER_OF":
        return states.get(slot.matchId)?.loser ?? null;
    }
  };

  // `matches` est trié par ordre de jeu : les matchs dont dépend un slot sont déjà calculés.
  for (const match of bracket.matches) {
    const participants = [resolve(match.slots[0]), resolve(match.slots[1])] as const;
    const result = results[match.id];

    if (match.bye) {
      if (result !== undefined) return err({ code: "BYE_MATCH", matchId: match.id });
      const qualified = participants[0] ?? participants[1];
      states.set(match.id, {
        id: match.id,
        status: "BYE",
        participants,
        winner: qualified,
        loser: null,
      });
      continue;
    }

    const [a, b] = participants;
    if (a === null || b === null) {
      if (result !== undefined) return err({ code: "MATCH_NOT_READY", matchId: match.id });
      states.set(match.id, {
        id: match.id,
        status: "WAITING",
        participants,
        winner: null,
        loser: null,
      });
      continue;
    }
    if (result === undefined) {
      states.set(match.id, {
        id: match.id,
        status: "READY",
        participants,
        winner: null,
        loser: null,
      });
      continue;
    }

    const winner = eliminationWinner(result, a, b);
    if (!winner.ok) return err({ code: winner.error, matchId: match.id });
    states.set(match.id, {
      id: match.id,
      status: "COMPLETED",
      participants,
      winner: winner.value,
      loser: winner.value === a ? b : a,
    });
  }

  const matches = bracket.matches.map((m) => states.get(m.id) as EliminationMatchState);
  const final = states.get(bracket.finalId);
  const thirdPlace = bracket.thirdPlaceId === null ? undefined : states.get(bracket.thirdPlaceId);
  const completed =
    final?.status === "COMPLETED" &&
    (thirdPlace === undefined || thirdPlace.status === "COMPLETED");

  return ok({
    matches,
    placements: placementsOf(bracket, states),
    champion: final?.winner ?? null,
    completed,
  });
}

/**
 * Vainqueur d'un match à élimination entre `a` et `b`, d'après son résultat. Partagé avec la
 * double élimination.
 */
export function eliminationWinner(
  result: EliminationResult,
  a: ParticipantId,
  b: ParticipantId,
): Result<ParticipantId, "RESULT_MISMATCH" | "INVALID_RESULT"> {
  if (result.type === "FORFEIT") {
    if (result.forfeitedBy === a) return ok(b);
    if (result.forfeitedBy === b) return ok(a);
    return err("RESULT_MISMATCH");
  }
  const ids = Object.keys(result.games);
  if (ids.length !== 2 || !ids.includes(a) || !ids.includes(b)) return err("RESULT_MISMATCH");
  const gamesA = result.games[a] ?? -1;
  const gamesB = result.games[b] ?? -1;
  const valid = [gamesA, gamesB].every((g) => Number.isInteger(g) && g >= 0);
  if (!valid || gamesA === gamesB) return err("INVALID_RESULT");
  return ok(gamesA > gamesB ? a : b);
}

function placementsOf(
  bracket: SingleEliminationBracket,
  states: ReadonlyMap<EliminationMatchId, EliminationMatchState>,
): EliminationPlacement[] {
  const seeds = new Map<ParticipantId, number>();
  const ranks = new Map<ParticipantId, number | null>();
  for (const match of bracket.matches) {
    for (const slot of match.slots) {
      if (slot.type === "SEED") {
        seeds.set(slot.participantId, slot.seed);
        ranks.set(slot.participantId, null);
      }
    }
  }

  for (const match of bracket.matches) {
    const state = states.get(match.id);
    if (state?.status !== "COMPLETED" || state.winner === null || state.loser === null) continue;
    if (match.kind === "FINAL") {
      ranks.set(state.winner, 1);
      ranks.set(state.loser, 2);
    } else if (match.kind === "THIRD_PLACE") {
      ranks.set(state.winner, 3);
      ranks.set(state.loser, 4);
    } else if (match.loserTo === null) {
      // Éliminé au tour r : places partagées à partir de 2^(tours - r) + 1.
      ranks.set(state.loser, 2 ** (bracket.rounds - match.round) + 1);
    }
  }

  return [...ranks.entries()]
    .map(([participantId, rank]) => ({ participantId, rank }))
    .sort(
      (x, y) =>
        (x.rank ?? Number.POSITIVE_INFINITY) - (y.rank ?? Number.POSITIVE_INFINITY) ||
        (seeds.get(x.participantId) ?? 0) - (seeds.get(y.participantId) ?? 0),
    );
}
