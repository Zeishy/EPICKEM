import { describe, expect, it } from "vitest";
import type { SeededParticipant } from "./seeding.ts";
import {
  bracketSeedOrder,
  computeSingleEliminationState,
  generateSingleElimination,
  type EliminationResult,
  type SingleEliminationBracket,
  type SingleEliminationOptions,
} from "./single-elimination.ts";

function seeded(count: number): SeededParticipant[] {
  return Array.from({ length: count }, (_, i) => ({ participantId: `p${i + 1}`, seed: i + 1 }));
}

function generate(count: number, options?: SingleEliminationOptions): SingleEliminationBracket {
  const result = generateSingleElimination(seeded(count), options);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

/** Joue tout l'arbre : le meilleur seed (numéro le plus petit) gagne toujours 2-0. */
function playFavourites(bracket: SingleEliminationBracket): Record<string, EliminationResult> {
  const results: Record<string, EliminationResult> = {};
  for (;;) {
    const state = computeSingleEliminationState(bracket, results);
    if (!state.ok) throw new Error(state.error.code);
    const ready = state.value.matches.find((m) => m.status === "READY");
    if (ready === undefined) return results;
    const [a, b] = ready.participants as [string, string];
    const [winner, loser] = Number(a.slice(1)) < Number(b.slice(1)) ? [a, b] : [b, a];
    results[ready.id] = { type: "PLAYED", games: { [winner]: 2, [loser]: 0 } };
  }
}

describe("bracketSeedOrder", () => {
  it("place les seeds pour que les meilleurs se croisent le plus tard possible", () => {
    expect(bracketSeedOrder(2)).toEqual([1, 2]);
    expect(bracketSeedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(bracketSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it("oppose toujours deux seeds dont la somme vaut taille + 1 au premier tour", () => {
    const order = bracketSeedOrder(32);
    for (let i = 0; i < order.length; i += 2) {
      expect((order[i] ?? 0) + (order[i + 1] ?? 0)).toBe(33);
    }
  });
});

describe("generateSingleElimination", () => {
  it.each([
    { n: 2, size: 2, byes: 0, rounds: 1 },
    { n: 3, size: 4, byes: 1, rounds: 2 },
    { n: 5, size: 8, byes: 3, rounds: 3 },
    { n: 8, size: 8, byes: 0, rounds: 3 },
    { n: 13, size: 16, byes: 3, rounds: 4 },
    { n: 16, size: 16, byes: 0, rounds: 4 },
    { n: 33, size: 64, byes: 31, rounds: 6 },
  ])("génère l'arbre pour $n participants", ({ n, size, byes, rounds }) => {
    const bracket = generate(n);
    expect(bracket).toMatchObject({ size, byes, rounds, thirdPlaceId: null });
    expect(bracket.matches).toHaveLength(size - 1);

    const firstRound = bracket.matches.filter((m) => m.round === 1);
    expect(firstRound).toHaveLength(size / 2);
    expect(firstRound.filter((m) => m.bye)).toHaveLength(byes);

    // Chaque participant apparaît une fois au premier tour, jamais deux exempts ensemble.
    const ids = firstRound.flatMap((m) =>
      m.slots.flatMap((s) => (s.type === "SEED" ? [s.participantId] : [])),
    );
    expect(new Set(ids).size).toBe(n);
    for (const match of firstRound) {
      expect(match.slots.some((s) => s.type === "SEED")).toBe(true);
    }
  });

  it.each([3, 5, 13, 33])("donne les exempts aux meilleurs seeds (%i participants)", (n) => {
    const bracket = generate(n);
    const seedsWithBye = bracket.matches
      .filter((m) => m.bye)
      .flatMap((m) => m.slots.flatMap((s) => (s.type === "SEED" ? [s.seed] : [])))
      .sort((a, b) => a - b);
    expect(seedsWithBye).toEqual(Array.from({ length: bracket.byes }, (_, i) => i + 1));
  });

  it("numérote les matchs dans l'ordre de jeu et relie chaque vainqueur au tour suivant", () => {
    const bracket = generate(8);
    expect(bracket.matches.map((m) => m.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(bracket.matches.map((m) => m.id)).toEqual([
      "R1-M1",
      "R1-M2",
      "R1-M3",
      "R1-M4",
      "R2-M1",
      "R2-M2",
      "R3-M1",
    ]);
    expect(bracket.finalId).toBe("R3-M1");

    const byId = new Map(bracket.matches.map((m) => [m.id, m]));
    expect(byId.get("R1-M1")?.winnerTo).toEqual({ matchId: "R2-M1", slot: 0 });
    expect(byId.get("R1-M2")?.winnerTo).toEqual({ matchId: "R2-M1", slot: 1 });
    expect(byId.get("R1-M4")?.winnerTo).toEqual({ matchId: "R2-M2", slot: 1 });
    expect(byId.get("R3-M1")).toMatchObject({ kind: "FINAL", winnerTo: null, loserTo: null });

    // Le lien `winnerTo` et le slot `WINNER_OF` du match suivant disent la même chose.
    for (const match of bracket.matches) {
      if (match.winnerTo === null) continue;
      const next = byId.get(match.winnerTo.matchId);
      expect(next?.slots[match.winnerTo.slot]).toEqual({ type: "WINNER_OF", matchId: match.id });
    }
  });

  it("ajoute une petite finale, jouée avant la finale, avec les perdants des demi-finales", () => {
    const bracket = generate(5, { thirdPlaceMatch: true });
    expect(bracket.thirdPlaceId).toBe("P3");
    expect(bracket.matches).toHaveLength(8);

    const ids = bracket.matches.map((m) => m.id);
    expect(ids.indexOf("P3")).toBe(ids.indexOf("R3-M1") - 1);

    const byId = new Map(bracket.matches.map((m) => [m.id, m]));
    expect(byId.get("P3")).toMatchObject({
      kind: "THIRD_PLACE",
      round: 3,
      slots: [
        { type: "LOSER_OF", matchId: "R2-M1" },
        { type: "LOSER_OF", matchId: "R2-M2" },
      ],
    });
    expect(byId.get("R2-M1")?.loserTo).toEqual({ matchId: "P3", slot: 0 });
    expect(byId.get("R2-M2")?.loserTo).toEqual({ matchId: "P3", slot: 1 });
    expect(byId.get("R1-M1")?.loserTo).toBeNull();
  });

  it("refuse moins de deux participants", () => {
    expect(generateSingleElimination([])).toEqual({ ok: false, error: "NOT_ENOUGH_PARTICIPANTS" });
    expect(generateSingleElimination(seeded(1)).ok).toBe(false);
  });

  it("refuse un participant en double", () => {
    const participants = [
      { participantId: "a", seed: 1 },
      { participantId: "a", seed: 2 },
    ];
    expect(generateSingleElimination(participants)).toEqual({
      ok: false,
      error: "DUPLICATE_PARTICIPANT",
    });
  });

  it.each([[[1, 1, 2]], [[1, 2, 4]], [[0, 1, 2]], [[1, 2, 2.5]]])(
    "refuse des seeds qui ne vont pas de 1 à N (%j)",
    (seeds) => {
      const participants = seeds.map((seed, i) => ({ participantId: `p${i}`, seed }));
      expect(generateSingleElimination(participants)).toEqual({
        ok: false,
        error: "INVALID_SEEDS",
      });
    },
  );

  it("refuse une petite finale à moins de quatre participants", () => {
    expect(generateSingleElimination(seeded(3), { thirdPlaceMatch: true })).toEqual({
      ok: false,
      error: "THIRD_PLACE_NEEDS_FOUR_PARTICIPANTS",
    });
    expect(generateSingleElimination(seeded(4), { thirdPlaceMatch: true }).ok).toBe(true);
  });
});

describe("computeSingleEliminationState", () => {
  it("qualifie d'office les exempts et attend les autres résultats", () => {
    const bracket = generate(3);
    const state = computeSingleEliminationState(bracket, {});
    expect(state.ok && state.value.matches).toEqual([
      { id: "R1-M1", status: "BYE", participants: ["p1", null], winner: "p1", loser: null },
      { id: "R1-M2", status: "READY", participants: ["p2", "p3"], winner: null, loser: null },
      { id: "R2-M1", status: "WAITING", participants: ["p1", null], winner: null, loser: null },
    ]);
    expect(state.ok && state.value.completed).toBe(false);
  });

  it("fait avancer le vainqueur, y compris sur forfait", () => {
    const bracket = generate(3);
    const state = computeSingleEliminationState(bracket, {
      "R1-M2": { type: "FORFEIT", forfeitedBy: "p2" },
    });
    expect(state.ok && state.value.matches[2]).toMatchObject({
      status: "READY",
      participants: ["p1", "p3"],
    });
  });

  it.each([2, 3, 5, 8, 13, 16, 33])("va jusqu'au bout et classe les %i participants", (n) => {
    const bracket = generate(n);
    const state = computeSingleEliminationState(bracket, playFavourites(bracket));
    if (!state.ok) throw new Error(state.error.code);

    expect(state.value.completed).toBe(true);
    expect(state.value.champion).toBe("p1");
    expect(state.value.matches.every((m) => m.status === "COMPLETED" || m.status === "BYE")).toBe(
      true,
    );

    // Les favoris gagnent toujours : place partagée = plus petite puissance de 2 ≥ seed, + 1.
    const expected = (seed: number) => (seed === 1 ? 1 : 2 ** Math.ceil(Math.log2(seed)) / 2 + 1);
    expect(state.value.placements).toHaveLength(n);
    for (const { participantId, rank } of state.value.placements) {
      expect(rank).toBe(expected(Number(participantId.slice(1))));
    }
  });

  it("classe 3e et 4e les joueurs de la petite finale", () => {
    const bracket = generate(8, { thirdPlaceMatch: true });
    const results = playFavourites(bracket);
    expect(results.P3).toEqual({ type: "PLAYED", games: { p3: 2, p4: 0 } });

    const state = computeSingleEliminationState(bracket, results);
    if (!state.ok) throw new Error(state.error.code);
    expect(state.value.completed).toBe(true);
    expect(state.value.placements.slice(0, 4)).toEqual([
      { participantId: "p1", rank: 1 },
      { participantId: "p2", rank: 2 },
      { participantId: "p3", rank: 3 },
      { participantId: "p4", rank: 4 },
    ]);
  });

  it("n'est pas terminé tant que la petite finale n'est pas jouée", () => {
    const bracket = generate(4, { thirdPlaceMatch: true });
    const results = playFavourites(bracket);
    delete results.P3;
    const state = computeSingleEliminationState(bracket, results);
    expect(state.ok && state.value.champion).toBe("p1");
    expect(state.ok && state.value.completed).toBe(false);
  });

  it("laisse la place à null pour les participants encore en course", () => {
    const bracket = generate(4);
    const state = computeSingleEliminationState(bracket, {
      "R1-M1": { type: "PLAYED", games: { p1: 2, p4: 1 } },
    });
    expect(state.ok && state.value.placements).toEqual([
      { participantId: "p4", rank: 3 },
      { participantId: "p1", rank: null },
      { participantId: "p2", rank: null },
      { participantId: "p3", rank: null },
    ]);
  });

  it("répercute une correction de résultat sur la suite de l'arbre", () => {
    const bracket = generate(4);
    const results: Record<string, EliminationResult> = {
      "R1-M1": { type: "PLAYED", games: { p1: 2, p4: 0 } },
      "R1-M2": { type: "PLAYED", games: { p2: 2, p3: 0 } },
    };
    results["R1-M1"] = { type: "PLAYED", games: { p1: 1, p4: 2 } };
    const state = computeSingleEliminationState(bracket, results);
    expect(state.ok && state.value.matches[2]?.participants).toEqual(["p4", "p2"]);
  });

  it("signale un résultat aval devenu incohérent après une correction", () => {
    const bracket = generate(4);
    const state = computeSingleEliminationState(bracket, {
      "R1-M1": { type: "PLAYED", games: { p1: 1, p4: 2 } },
      "R1-M2": { type: "PLAYED", games: { p2: 2, p3: 0 } },
      "R2-M1": { type: "PLAYED", games: { p1: 2, p2: 0 } },
    });
    expect(state).toEqual({ ok: false, error: { code: "RESULT_MISMATCH", matchId: "R2-M1" } });
  });

  it.each([
    [{ "R9-M9": { type: "FORFEIT", forfeitedBy: "p1" } }, "UNKNOWN_MATCH", "R9-M9"],
    [{ "R1-M1": { type: "FORFEIT", forfeitedBy: "p1" } }, "BYE_MATCH", "R1-M1"],
    [{ "R2-M1": { type: "FORFEIT", forfeitedBy: "p1" } }, "MATCH_NOT_READY", "R2-M1"],
    [{ "R1-M2": { type: "FORFEIT", forfeitedBy: "p9" } }, "RESULT_MISMATCH", "R1-M2"],
    [{ "R1-M2": { type: "PLAYED", games: { p2: 2, p9: 0 } } }, "RESULT_MISMATCH", "R1-M2"],
    [{ "R1-M2": { type: "PLAYED", games: { p2: 1, p3: 1 } } }, "INVALID_RESULT", "R1-M2"],
    [{ "R1-M2": { type: "PLAYED", games: { p2: -1, p3: 0 } } }, "INVALID_RESULT", "R1-M2"],
    [{ "R1-M2": { type: "PLAYED", games: { p2: 1.5, p3: 0 } } }, "INVALID_RESULT", "R1-M2"],
  ] as const)("refuse un résultat invalide (%j → %s)", (results, code, matchId) => {
    const bracket = generate(3);
    expect(computeSingleEliminationState(bracket, results)).toEqual({
      ok: false,
      error: { code, matchId },
    });
  });
});
