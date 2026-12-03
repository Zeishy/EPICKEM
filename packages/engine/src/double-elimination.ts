import { err, ok, type Result } from "@epickem/shared";
import type { ParticipantId, SeededParticipant } from "./seeding.ts";
import {
  eliminationWinner,
  generateSingleElimination,
  type BracketLink,
  type BracketSlot,
  type EliminationMatchId,
  type EliminationPlacement,
  type EliminationResult,
  type MatchStatus,
} from "./single-elimination.ts";

/**
 * Double élimination : un winner bracket (l'arbre de l'élimination simple), un loser bracket
 * qui reçoit les perdants du winner bracket, puis une grande finale, avec un reset facultatif.
 * Un participant n'est éliminé qu'après sa deuxième défaite.
 *
 * Comme pour l'élimination simple (ADR-003), l'arbre est généré une fois ; l'état est
 * recalculé à chaque fois depuis les résultats.
 */

/** Arbre d'un match : `Match.bracket` (`BracketCote`). */
export type BracketSide = "WINNER" | "LOSER" | "GRAND_FINAL";

export type DoubleEliminationMatchKind =
  | "MATCH"
  | "WINNER_FINAL"
  | "LOSER_FINAL"
  | "GRAND_FINAL"
  /** 2e grande finale, jouée seulement si le participant venu du loser bracket gagne la 1re. */
  | "GRAND_FINAL_RESET";

export interface DoubleEliminationMatch {
  /** Identifiant stable : `W2-M1` (winner bracket), `L3-M2` (loser bracket), `GF`, `GF2`. */
  readonly id: EliminationMatchId;
  readonly side: BracketSide;
  /** Tour dans son arbre : `Match.tour`. La grande finale est au tour 1, le reset au tour 2. */
  readonly round: number;
  /** Position dans l'étape, de 1 au nombre de matchs, dans un ordre de jeu possible : `Match.ordre`. */
  readonly order: number;
  readonly kind: DoubleEliminationMatchKind;
  readonly slots: readonly [BracketSlot, BracketSlot];
  /** Exempt : un seul participant, qualifié d'office. Le match n'est pas joué. */
  readonly bye: boolean;
  /** Où part le vainqueur : `Match.matchSuivantVainqueur` et `slotSuivantVainqueur`. */
  readonly winnerTo: BracketLink | null;
  /** Où part le perdant du winner bracket, dans le loser bracket : `Match.matchSuivantPerdant`. */
  readonly loserTo: BracketLink | null;
  /** Place du perdant quand ce match l'élimine (loser bracket) ; `null` sinon. */
  readonly loserPlacement: number | null;
}

export interface DoubleEliminationBracket {
  /** Places du winner bracket, puissance de 2. */
  readonly size: number;
  /** Nombre d'exempts au premier tour du winner bracket, attribués aux meilleurs seeds. */
  readonly byes: number;
  readonly winnerRounds: number;
  readonly loserRounds: number;
  /** Tous les matchs, dans un ordre de jeu possible : chacun après ceux dont il dépend. */
  readonly matches: readonly DoubleEliminationMatch[];
  readonly grandFinalId: EliminationMatchId;
  readonly resetId: EliminationMatchId | null;
}

export interface DoubleEliminationOptions {
  /**
   * Reset de la grande finale : si le participant venu du loser bracket gagne la grande
   * finale, les deux ont alors une défaite chacun et rejouent un match décisif. Par défaut, oui.
   */
  readonly grandFinalReset?: boolean;
}

export type DoubleEliminationError =
  "NOT_ENOUGH_PARTICIPANTS" | "DUPLICATE_PARTICIPANT" | "INVALID_SEEDS";

interface Draft {
  readonly id: EliminationMatchId;
  readonly side: BracketSide;
  readonly round: number;
  readonly kind: DoubleEliminationMatchKind;
  readonly slots: readonly [BracketSlot, BracketSlot];
  readonly loserPlacement: number | null;
}

const winnerOfMatch = (matchId: EliminationMatchId): BracketSlot => ({
  type: "WINNER_OF",
  matchId,
});
const loserOfMatch = (matchId: EliminationMatchId): BracketSlot => ({ type: "LOSER_OF", matchId });

/**
 * Génère l'arbre de double élimination pour des participants déjà seedés.
 *
 * - Winner bracket : l'arbre de `generateSingleElimination`, avec les mêmes exempts.
 * - Loser bracket : 2 × (tours du winner bracket - 1) tours. Les tours impairs opposent les
 *   survivants du loser bracket entre eux (le 1er, les perdants du 1er tour du winner
 *   bracket) ; les tours pairs leur opposent les perdants du tour suivant du winner bracket,
 *   dans un ordre inversé un tour sur deux pour retarder les revanches.
 * - Grande finale : vainqueur du winner bracket contre vainqueur du loser bracket, puis reset.
 *
 * Les exempts se propagent : un match du loser bracket qui ne peut recevoir qu'un participant
 * devient un exempt, et un match qui ne peut en recevoir aucun est supprimé.
 */
export function generateDoubleElimination(
  participants: readonly SeededParticipant[],
  options: DoubleEliminationOptions = {},
): Result<DoubleEliminationBracket, DoubleEliminationError> {
  const single = generateSingleElimination(participants);
  if (!single.ok) {
    // Sans petite finale, l'élimination simple ne renvoie que ces trois erreurs.
    return err(single.error as DoubleEliminationError);
  }
  const { size, byes, rounds: winnerRounds } = single.value;
  const loserRounds = 2 * (winnerRounds - 1);
  const reset = options.grandFinalReset ?? true;

  const w = (round: number, position: number) => `W${round}-M${position}`;
  const l = (round: number, position: number) => `L${round}-M${position}`;

  // Winner bracket : l'élimination simple, identifiants renommés de `R` en `W`.
  const rename = (slot: BracketSlot): BracketSlot =>
    slot.type === "WINNER_OF" ? winnerOfMatch(slot.matchId.replace(/^R/, "W")) : slot;
  const winnerByRound = new Map<number, Draft[]>();
  for (const match of single.value.matches) {
    const list = winnerByRound.get(match.round) ?? [];
    list.push({
      id: match.id.replace(/^R/, "W"),
      side: "WINNER",
      round: match.round,
      kind: match.round === winnerRounds ? "WINNER_FINAL" : "MATCH",
      slots: [rename(match.slots[0]), rename(match.slots[1])],
      loserPlacement: null,
    });
    winnerByRound.set(match.round, list);
  }

  // Loser bracket. Dans un tableau complet, chaque match élimine un participant : la place
  // de l'éliminé est le nombre de participants encore en course après son tour, plus un.
  const loserCount = (round: number) => {
    if (round === 1) return size / 4;
    const j = Math.floor(round / 2);
    return round % 2 === 0 ? size / 2 ** (j + 1) : size / 2 ** (j + 2);
  };
  const loserByRound = new Map<number, Draft[]>();
  let eliminated = 0;
  for (let round = 1; round <= loserRounds; round++) {
    const count = loserCount(round);
    eliminated += count;
    const list: Draft[] = [];
    for (let i = 1; i <= count; i++) {
      let slots: [BracketSlot, BracketSlot];
      if (round === 1) {
        slots = [loserOfMatch(w(1, 2 * i - 1)), loserOfMatch(w(1, 2 * i))];
      } else if (round % 2 === 0) {
        const j = round / 2;
        const from = j % 2 === 1 ? count - i + 1 : i;
        slots = [loserOfMatch(w(j + 1, from)), winnerOfMatch(l(round - 1, i))];
      } else {
        slots = [winnerOfMatch(l(round - 1, 2 * i - 1)), winnerOfMatch(l(round - 1, 2 * i))];
      }
      list.push({
        id: l(round, i),
        side: "LOSER",
        round,
        kind: round === loserRounds ? "LOSER_FINAL" : "MATCH",
        slots,
        loserPlacement: size - eliminated + 1,
      });
    }
    loserByRound.set(round, list);
  }

  const grandFinalId = "GF";
  const resetId = reset ? "GF2" : null;
  const drafts: Draft[] = [...(winnerByRound.get(1) ?? [])];
  for (let j = 1; j < winnerRounds; j++) {
    drafts.push(
      ...(winnerByRound.get(j + 1) ?? []),
      ...(loserByRound.get(2 * j - 1) ?? []),
      ...(loserByRound.get(2 * j) ?? []),
    );
  }
  drafts.push({
    id: grandFinalId,
    side: "GRAND_FINAL",
    round: 1,
    kind: "GRAND_FINAL",
    slots: [
      winnerOfMatch(w(winnerRounds, 1)),
      // Avec 2 participants, il n'y a pas de loser bracket : le perdant va en grande finale.
      winnerRounds === 1 ? loserOfMatch(w(1, 1)) : winnerOfMatch(l(loserRounds, 1)),
    ],
    loserPlacement: null,
  });
  if (resetId !== null) {
    drafts.push({
      id: resetId,
      side: "GRAND_FINAL",
      round: 2,
      kind: "GRAND_FINAL_RESET",
      slots: [winnerOfMatch(grandFinalId), loserOfMatch(grandFinalId)],
      loserPlacement: null,
    });
  }

  // Propagation des exempts : un match est vide (aucun participant possible) ou exempt (un
  // seul). Les drafts sont dans l'ordre de jeu, donc les matchs amont sont déjà évalués.
  const shape = new Map<EliminationMatchId, "VOID" | "BYE" | "PLAYED">();
  const isEmpty = (slot: BracketSlot): boolean => {
    switch (slot.type) {
      case "SEED":
        return false;
      case "BYE":
        return true;
      case "WINNER_OF":
        return shape.get(slot.matchId) === "VOID";
      case "LOSER_OF":
        return shape.get(slot.matchId) !== "PLAYED";
    }
  };
  for (const draft of drafts) {
    const empty = draft.slots.filter(isEmpty).length;
    shape.set(draft.id, empty === 2 ? "VOID" : empty === 1 ? "BYE" : "PLAYED");
  }

  const kept = drafts
    .filter((d) => shape.get(d.id) !== "VOID")
    .map((d) => ({
      ...d,
      slots: d.slots.map((slot) => (isEmpty(slot) ? { type: "BYE" } : slot)) as [
        BracketSlot,
        BracketSlot,
      ],
    }));

  // Liens vers le match suivant, déduits des slots. Le reset reprend les deux participants de
  // la grande finale sous condition : il n'est pas un « match suivant » au sens du modèle.
  const winnerTo = new Map<EliminationMatchId, BracketLink>();
  const loserTo = new Map<EliminationMatchId, BracketLink>();
  for (const match of kept) {
    if (match.kind === "GRAND_FINAL_RESET") continue;
    match.slots.forEach((slot, index) => {
      const link = { matchId: match.id, slot: index as 0 | 1 };
      if (slot.type === "WINNER_OF") winnerTo.set(slot.matchId, link);
      if (slot.type === "LOSER_OF") loserTo.set(slot.matchId, link);
    });
  }

  const matches = kept.map((match, i) => ({
    ...match,
    order: i + 1,
    bye: shape.get(match.id) === "BYE",
    winnerTo: winnerTo.get(match.id) ?? null,
    loserTo: loserTo.get(match.id) ?? null,
  }));

  return ok({ size, byes, winnerRounds, loserRounds, matches, grandFinalId, resetId });
}

export type DoubleEliminationMatchStatus =
  | MatchStatus
  /** Reset de la grande finale inutile : le vainqueur du winner bracket a gagné la 1re. */
  | "NOT_NEEDED";

export interface DoubleEliminationMatchState {
  readonly id: EliminationMatchId;
  readonly status: DoubleEliminationMatchStatus;
  /** Participants connus à ce stade, par slot ; `null` pour un slot pas encore décidé ou un exempt. */
  readonly participants: readonly [ParticipantId | null, ParticipantId | null];
  readonly winner: ParticipantId | null;
  readonly loser: ParticipantId | null;
}

export interface DoubleEliminationState {
  /** Dans le même ordre que `bracket.matches`. */
  readonly matches: readonly DoubleEliminationMatchState[];
  /**
   * Tous les participants, par place puis par seed : 1, 2, 3, 4, 5, 5, 7, 7, 9… Un éliminé du
   * loser bracket partage sa place avec les éliminés du même tour. `null` : encore en course.
   */
  readonly placements: readonly EliminationPlacement[];
  readonly champion: ParticipantId | null;
  /** Vrai quand la grande finale est jouée, et le reset s'il a lieu. */
  readonly completed: boolean;
}

export type DoubleEliminationStateErrorCode =
  | "UNKNOWN_MATCH"
  | "BYE_MATCH"
  | "MATCH_NOT_READY"
  | "RESULT_MISMATCH"
  | "INVALID_RESULT"
  /** Un résultat vise le reset alors que le vainqueur du winner bracket a gagné la grande finale. */
  | "RESET_NOT_NEEDED";

export interface DoubleEliminationStateError {
  readonly code: DoubleEliminationStateErrorCode;
  readonly matchId: EliminationMatchId;
}

/** Calcule l'état de l'arbre à partir des résultats : participants, qualifiés, éliminés, places. */
export function computeDoubleEliminationState(
  bracket: DoubleEliminationBracket,
  results: Readonly<Record<EliminationMatchId, EliminationResult>>,
): Result<DoubleEliminationState, DoubleEliminationStateError> {
  const byId = new Map(bracket.matches.map((m) => [m.id, m]));
  for (const matchId of Object.keys(results)) {
    if (!byId.has(matchId)) return err({ code: "UNKNOWN_MATCH", matchId });
  }

  const states = new Map<EliminationMatchId, DoubleEliminationMatchState>();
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
  const set = (
    id: EliminationMatchId,
    status: DoubleEliminationMatchStatus,
    participants: readonly [ParticipantId | null, ParticipantId | null],
    winner: ParticipantId | null = null,
    loser: ParticipantId | null = null,
  ) => states.set(id, { id, status, participants, winner, loser });

  for (const match of bracket.matches) {
    const participants = [resolve(match.slots[0]), resolve(match.slots[1])] as const;
    const result = results[match.id];

    if (match.kind === "GRAND_FINAL_RESET") {
      const final = states.get(bracket.grandFinalId);
      if (final?.status === "COMPLETED" && final.winner === final.participants[0]) {
        if (result !== undefined) return err({ code: "RESET_NOT_NEEDED", matchId: match.id });
        set(match.id, "NOT_NEEDED", [null, null]);
        continue;
      }
    }

    if (match.bye) {
      if (result !== undefined) return err({ code: "BYE_MATCH", matchId: match.id });
      set(match.id, "BYE", participants, participants[0] ?? participants[1]);
      continue;
    }

    const [a, b] = participants;
    if (a === null || b === null) {
      if (result !== undefined) return err({ code: "MATCH_NOT_READY", matchId: match.id });
      set(match.id, "WAITING", participants);
      continue;
    }
    if (result === undefined) {
      set(match.id, "READY", participants);
      continue;
    }
    const winner = eliminationWinner(result, a, b);
    if (!winner.ok) return err({ code: winner.error, matchId: match.id });
    set(match.id, "COMPLETED", participants, winner.value, winner.value === a ? b : a);
  }

  const final = states.get(bracket.grandFinalId);
  const reset = bracket.resetId === null ? undefined : states.get(bracket.resetId);
  // Le match qui décide du titre : le reset s'il a lieu, sinon la grande finale.
  const deciding =
    final?.status !== "COMPLETED"
      ? undefined
      : reset === undefined || reset.status === "NOT_NEEDED"
        ? final
        : reset;
  const champion = deciding?.status === "COMPLETED" ? deciding.winner : null;

  return ok({
    matches: bracket.matches.map((m) => states.get(m.id) as DoubleEliminationMatchState),
    placements: placementsOf(bracket, states, deciding),
    champion,
    completed: champion !== null,
  });
}

function placementsOf(
  bracket: DoubleEliminationBracket,
  states: ReadonlyMap<EliminationMatchId, DoubleEliminationMatchState>,
  deciding: DoubleEliminationMatchState | undefined,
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
    if (state?.status !== "COMPLETED" || state.loser === null) continue;
    if (match.loserPlacement !== null) ranks.set(state.loser, match.loserPlacement);
  }
  if (deciding?.status === "COMPLETED" && deciding.winner !== null && deciding.loser !== null) {
    ranks.set(deciding.winner, 1);
    ranks.set(deciding.loser, 2);
  }

  return [...ranks.entries()]
    .map(([participantId, rank]) => ({ participantId, rank }))
    .sort(
      (x, y) =>
        (x.rank ?? Number.POSITIVE_INFINITY) - (y.rank ?? Number.POSITIVE_INFINITY) ||
        (seeds.get(x.participantId) ?? 0) - (seeds.get(y.participantId) ?? 0),
    );
}
