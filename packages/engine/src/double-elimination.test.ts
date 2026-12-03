import { describe, expect, it } from "vitest";
import {
  computeDoubleEliminationState,
  generateDoubleElimination,
  type DoubleEliminationBracket,
  type DoubleEliminationOptions,
} from "./double-elimination.ts";
import { createRandom } from "./random.ts";
import type { SeededParticipant } from "./seeding.ts";
import type { EliminationResult } from "./single-elimination.ts";

function seeded(count: number): SeededParticipant[] {
  return Array.from({ length: count }, (_, i) => ({ participantId: `p${i + 1}`, seed: i + 1 }));
}

function generate(count: number, options?: DoubleEliminationOptions): DoubleEliminationBracket {
  const result = generateDoubleElimination(seeded(count), options);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const seedOf = (id: string) => Number(id.slice(1));
const favourite = (a: string, b: string) => (seedOf(a) < seedOf(b) ? a : b);

/** Joue tout l'arbre ; `pick` désigne le vainqueur de chaque match. */
function play(
  bracket: DoubleEliminationBracket,
  pick: (a: string, b: string, matchId: string) => string = favourite,
): Record<string, EliminationResult> {
  const results: Record<string, EliminationResult> = {};
  for (;;) {
    const state = computeDoubleEliminationState(bracket, results);
    if (!state.ok) throw new Error(JSON.stringify(state.error));
    const ready = state.value.matches.find((m) => m.status === "READY");
    if (ready === undefined) return results;
    const [a, b] = ready.participants as [string, string];
    const winner = pick(a, b, ready.id);
    const loser = winner === a ? b : a;
    results[ready.id] = { type: "PLAYED", games: { [winner]: 2, [loser]: 1 } };
  }
}

const SIZES = [2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 16, 17, 24, 33];

describe("generateDoubleElimination", () => {
  it("génère winner bracket, loser bracket, grande finale et reset pour 8 participants", () => {
    const bracket = generate(8);
    expect(bracket).toMatchObject({
      size: 8,
      byes: 0,
      winnerRounds: 3,
      loserRounds: 4,
      grandFinalId: "GF",
      resetId: "GF2",
    });
    expect(bracket.matches.map((m) => m.id)).toEqual([
      "W1-M1",
      "W1-M2",
      "W1-M3",
      "W1-M4",
      "W2-M1",
      "W2-M2",
      "L1-M1",
      "L1-M2",
      "L2-M1",
      "L2-M2",
      "W3-M1",
      "L3-M1",
      "L4-M1",
      "GF",
      "GF2",
    ]);
    expect(bracket.matches.map((m) => m.order)).toEqual(bracket.matches.map((_, i) => i + 1));

    const byId = new Map(bracket.matches.map((m) => [m.id, m]));
    expect(byId.get("W1-M1")).toMatchObject({
      side: "WINNER",
      winnerTo: { matchId: "W2-M1", slot: 0 },
      loserTo: { matchId: "L1-M1", slot: 0 },
    });
    // Les perdants du 2e tour du winner bracket arrivent en ordre inversé.
    expect(byId.get("W2-M1")?.loserTo).toEqual({ matchId: "L2-M2", slot: 0 });
    expect(byId.get("W2-M2")?.loserTo).toEqual({ matchId: "L2-M1", slot: 0 });
    expect(byId.get("W3-M1")).toMatchObject({
      kind: "WINNER_FINAL",
      winnerTo: { matchId: "GF", slot: 0 },
      loserTo: { matchId: "L4-M1", slot: 0 },
    });
    expect(byId.get("L4-M1")).toMatchObject({
      kind: "LOSER_FINAL",
      side: "LOSER",
      winnerTo: { matchId: "GF", slot: 1 },
      loserPlacement: 3,
    });
    expect(byId.get("GF")).toMatchObject({ side: "GRAND_FINAL", round: 1, winnerTo: null });
    expect(byId.get("GF2")).toMatchObject({ kind: "GRAND_FINAL_RESET", round: 2 });
    expect(["L1-M1", "L2-M1", "L3-M1", "L4-M1"].map((id) => byId.get(id)?.loserPlacement)).toEqual([
      7, 5, 4, 3,
    ]);
  });

  it("se passe du reset sur demande", () => {
    const bracket = generate(4, { grandFinalReset: false });
    expect(bracket.resetId).toBeNull();
    expect(bracket.matches.map((m) => m.id).at(-1)).toBe("GF");
  });

  it("envoie le perdant directement en grande finale avec 2 participants", () => {
    const bracket = generate(2);
    expect(bracket.loserRounds).toBe(0);
    expect(bracket.matches.map((m) => m.id)).toEqual(["W1-M1", "GF", "GF2"]);
    expect(bracket.matches[0]?.loserTo).toEqual({ matchId: "GF", slot: 1 });
  });

  it("propage les exempts dans le loser bracket (5 participants)", () => {
    const bracket = generate(5);
    const byId = new Map(bracket.matches.map((m) => [m.id, m]));
    // W1-M3 (2 contre exempt) et W1-M4 (3 contre exempt) n'ont pas de perdant : L1-M2 disparaît.
    expect(byId.has("L1-M2")).toBe(false);
    expect(byId.get("L1-M1")).toMatchObject({
      bye: true,
      slots: [{ type: "BYE" }, { type: "LOSER_OF", matchId: "W1-M2" }],
    });
    expect(byId.get("L2-M2")).toMatchObject({
      bye: true,
      slots: [{ type: "LOSER_OF", matchId: "W2-M1" }, { type: "BYE" }],
    });
    expect(byId.get("W1-M3")?.loserTo).toBeNull();
  });

  it.each(SIZES)("reste cohérent pour %i participants", (n) => {
    const bracket = generate(n);
    const ids = new Set<string>();
    for (const match of bracket.matches) {
      // Jamais deux exempts face à face, et chaque slot renvoie à un match déjà placé.
      expect(match.slots.filter((s) => s.type === "BYE").length).toBeLessThan(2);
      for (const slot of match.slots) {
        if (slot.type === "WINNER_OF" || slot.type === "LOSER_OF") {
          expect(ids.has(slot.matchId)).toBe(true);
        }
      }
      ids.add(match.id);
    }
    // Chaque participant est placé une fois au 1er tour du winner bracket.
    const seeds = bracket.matches.flatMap((m) =>
      m.slots.flatMap((s) => (s.type === "SEED" ? [s.seed] : [])),
    );
    expect(seeds.sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
  });

  it.each([
    [[], "NOT_ENOUGH_PARTICIPANTS"],
    [
      [
        { participantId: "a", seed: 1 },
        { participantId: "a", seed: 2 },
      ],
      "DUPLICATE_PARTICIPANT",
    ],
    [
      [
        { participantId: "a", seed: 1 },
        { participantId: "b", seed: 3 },
      ],
      "INVALID_SEEDS",
    ],
  ] as const)("refuse des participants invalides (%j → %s)", (participants, error) => {
    expect(generateDoubleElimination(participants)).toEqual({ ok: false, error });
  });
});

describe("computeDoubleEliminationState", () => {
  it.each(SIZES)("joue %i participants jusqu'au bout quand les favoris gagnent", (n) => {
    const bracket = generate(n);
    const results = play(bracket);
    const state = computeDoubleEliminationState(bracket, results);
    if (!state.ok) throw new Error(state.error.code);

    expect(state.value.champion).toBe("p1");
    expect(state.value.completed).toBe(true);
    // Chacun sauf le champion perd deux fois : 2N - 2 matchs joués, sans reset.
    expect(Object.keys(results)).toHaveLength(2 * n - 2);
    expect(state.value.matches.find((m) => m.id === "GF2")?.status).toBe("NOT_NEEDED");
    expect(state.value.placements.every((p) => p.rank !== null)).toBe(true);
    expect(state.value.placements.slice(0, 2).map((p) => p.participantId)).toEqual(["p1", "p2"]);
  });

  it("classe 8 participants : 1, 2, 3, 4, puis places partagées", () => {
    const bracket = generate(8);
    const state = computeDoubleEliminationState(bracket, play(bracket));
    expect(state.ok && state.value.placements).toEqual([
      { participantId: "p1", rank: 1 },
      { participantId: "p2", rank: 2 },
      { participantId: "p3", rank: 3 },
      { participantId: "p4", rank: 4 },
      { participantId: "p5", rank: 5 },
      { participantId: "p6", rank: 5 },
      { participantId: "p7", rank: 7 },
      { participantId: "p8", rank: 7 },
    ]);
  });

  it("joue le reset quand le participant du loser bracket gagne la grande finale", () => {
    const bracket = generate(4);
    // p2 gagne tout sauf contre p1 dans le winner bracket, puis prend sa revanche deux fois.
    const results = play(bracket, (a, b, matchId) =>
      matchId.startsWith("GF") && [a, b].includes("p2") ? "p2" : favourite(a, b),
    );
    expect(Object.keys(results)).toContain("GF2");
    const state = computeDoubleEliminationState(bracket, results);
    if (!state.ok) throw new Error(state.error.code);
    expect(state.value.champion).toBe("p2");
    expect(state.value.placements.slice(0, 2)).toEqual([
      { participantId: "p2", rank: 1 },
      { participantId: "p1", rank: 2 },
    ]);
    // 2N - 1 matchs : le champion a perdu une fois.
    expect(Object.keys(results)).toHaveLength(2 * 4 - 1);
  });

  it("attend le reset avant de désigner le champion", () => {
    const bracket = generate(2);
    const state = computeDoubleEliminationState(bracket, {
      "W1-M1": { type: "PLAYED", games: { p1: 2, p2: 0 } },
      GF: { type: "PLAYED", games: { p1: 1, p2: 2 } },
    });
    if (!state.ok) throw new Error(state.error.code);
    expect(state.value.champion).toBeNull();
    expect(state.value.completed).toBe(false);
    expect(state.value.matches.at(-1)).toMatchObject({
      status: "READY",
      participants: ["p2", "p1"],
    });
  });

  it("sacre le vainqueur de la grande finale sans reset", () => {
    const bracket = generate(2, { grandFinalReset: false });
    const state = computeDoubleEliminationState(bracket, {
      "W1-M1": { type: "PLAYED", games: { p1: 2, p2: 0 } },
      GF: { type: "PLAYED", games: { p1: 1, p2: 2 } },
    });
    expect(state.ok && [state.value.champion, state.value.completed]).toEqual(["p2", true]);
  });

  it("garde chacun en course jusqu'à sa deuxième défaite, quels que soient les résultats", () => {
    for (const n of SIZES) {
      for (let seed = 0; seed < 20; seed++) {
        const random = createRandom(`${n}-${seed}`);
        const bracket = generate(n);
        const results = play(bracket, (a, b) => (random() < 0.5 ? a : b));
        const state = computeDoubleEliminationState(bracket, results);
        if (!state.ok) throw new Error(state.error.code);

        const losses = new Map<string, number>();
        for (const match of state.value.matches) {
          if (match.loser !== null) losses.set(match.loser, (losses.get(match.loser) ?? 0) + 1);
        }
        const champion = state.value.champion ?? "";
        expect(state.value.completed).toBe(true);
        expect(losses.get(champion) ?? 0).toBeLessThanOrEqual(1);
        for (const { participantId, rank } of state.value.placements) {
          expect(rank).not.toBeNull();
          if (participantId !== champion) expect(losses.get(participantId)).toBe(2);
        }
      }
    }
  });

  it.each([
    [{ X: { type: "FORFEIT", forfeitedBy: "p1" } }, "UNKNOWN_MATCH", "X"],
    [{ "W1-M1": { type: "FORFEIT", forfeitedBy: "p1" } }, "BYE_MATCH", "W1-M1"],
    [{ "L2-M1": { type: "FORFEIT", forfeitedBy: "p3" } }, "MATCH_NOT_READY", "L2-M1"],
    [{ "W1-M2": { type: "PLAYED", games: { p2: 2, p9: 0 } } }, "RESULT_MISMATCH", "W1-M2"],
    [{ "W1-M2": { type: "PLAYED", games: { p2: 1, p3: 1 } } }, "INVALID_RESULT", "W1-M2"],
  ] as const)("refuse un résultat invalide (%j → %s)", (results, code, matchId) => {
    expect(computeDoubleEliminationState(generate(3), results)).toEqual({
      ok: false,
      error: { code, matchId },
    });
  });

  it("refuse un résultat pour un reset inutile", () => {
    const bracket = generate(2);
    expect(
      computeDoubleEliminationState(bracket, {
        "W1-M1": { type: "PLAYED", games: { p1: 2, p2: 0 } },
        GF: { type: "PLAYED", games: { p1: 2, p2: 0 } },
        GF2: { type: "PLAYED", games: { p1: 2, p2: 0 } },
      }),
    ).toEqual({ ok: false, error: { code: "RESET_NOT_NEEDED", matchId: "GF2" } });
  });
});
