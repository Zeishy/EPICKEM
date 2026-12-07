import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createRandom } from "./random.ts";
import type { SeededParticipant } from "./seeding.ts";
import {
  defaultSwissRounds,
  maxSwissRounds,
  pairSwissRound,
  rankSwiss,
  type SwissInput,
  type SwissOptions,
  type SwissResult,
  type SwissRound,
} from "./swiss.ts";

const options: SwissOptions = {
  scoring: { win: 3, draw: 1, loss: 0 },
  tiebreakers: ["BUCHHOLZ", "GAME_DIFFERENCE"],
};

function seeded(count: number): SeededParticipant[] {
  return Array.from({ length: count }, (_, i) => ({ participantId: `p${i + 1}`, seed: i + 1 }));
}

const seedOf = (id: string) => Number(id.slice(1));

function unwrap<T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/**
 * Joue toute la ronde suisse. `decide` donne le résultat de chaque match ; par défaut, le
 * meilleur seed gagne 2-0.
 */
function playSwiss(
  count: number,
  swissOptions: SwissOptions = options,
  decide: (a: string, b: string) => SwissResult = (a, b) => {
    const [winner, loser] = seedOf(a) < seedOf(b) ? [a, b] : [b, a];
    return { type: "PLAYED", games: { [winner]: 2, [loser]: 0 } };
  },
): SwissInput {
  const participants = seeded(count);
  const rounds: SwissRound[] = [];
  const results: Record<string, SwissResult> = {};
  const total = swissOptions.rounds ?? defaultSwissRounds(count);
  for (let r = 0; r < total; r++) {
    const round = unwrap(pairSwissRound({ participants, rounds, results, options: swissOptions }));
    rounds.push(round);
    for (const match of round.matches) results[match.id] = decide(...match.participants);
  }
  return { participants, rounds, results, options: swissOptions };
}

/** Résultats tirés au hasard (graine reproductible), avec quelques nuls et forfaits. */
function randomOutcomes(seed: number): (a: string, b: string) => SwissResult {
  const random = createRandom(seed);
  return (a, b) => {
    const roll = random();
    if (roll < 0.05) return { type: "FORFEIT", forfeitedBy: random() < 0.5 ? a : b };
    if (roll < 0.15) return { type: "PLAYED", games: { [a]: 1, [b]: 1 } };
    return roll < 0.575
      ? { type: "PLAYED", games: { [a]: 2, [b]: Math.floor(random() * 2) } }
      : { type: "PLAYED", games: { [a]: Math.floor(random() * 2), [b]: 2 } };
  };
}

describe("nombre de rondes", () => {
  it.each([
    [2, 1],
    [3, 2],
    [8, 3],
    [9, 4],
    [16, 4],
    [33, 6],
  ])("⌈log2 %i⌉ = %i par défaut", (n, rounds) => {
    expect(defaultSwissRounds(n)).toBe(rounds);
  });

  it("borne le nombre de rondes pour éviter les rematchs", () => {
    expect(maxSwissRounds(8)).toBe(7);
    expect(maxSwissRounds(7)).toBe(7);
  });
});

describe("pairSwissRound", () => {
  it("apparie la 1re ronde moitié haute contre moitié basse", () => {
    const round = unwrap(
      pairSwissRound({ participants: seeded(8), rounds: [], results: {}, options }),
    );
    expect(round.bye).toBeNull();
    expect(round.matches).toEqual([
      { id: "R1-M1", round: 1, order: 1, participants: ["p1", "p5"] },
      { id: "R1-M2", round: 1, order: 2, participants: ["p2", "p6"] },
      { id: "R1-M3", round: 1, order: 3, participants: ["p3", "p7"] },
      { id: "R1-M4", round: 1, order: 4, participants: ["p4", "p8"] },
    ]);
  });

  it("donne l'exempt au moins bien classé quand le nombre est impair", () => {
    const round = unwrap(
      pairSwissRound({ participants: seeded(5), rounds: [], results: {}, options }),
    );
    expect(round.bye).toBe("p5");
    expect(round.matches.map((m) => m.participants)).toEqual([
      ["p1", "p3"],
      ["p2", "p4"],
    ]);
  });

  it("apparie les participants à score égal à la 2e ronde", () => {
    const participants = seeded(8);
    const first = unwrap(pairSwissRound({ participants, rounds: [], results: {}, options }));
    const results: Record<string, SwissResult> = {};
    for (const match of first.matches) {
      const [a, b] = match.participants;
      results[match.id] = { type: "PLAYED", games: { [a]: 2, [b]: 0 } };
    }
    const second = unwrap(pairSwissRound({ participants, rounds: [first], results, options }));
    // Vainqueurs (p1 à p4) entre eux, perdants (p5 à p8) entre eux.
    expect(second.matches.map((m) => m.participants)).toEqual([
      ["p1", "p3"],
      ["p2", "p4"],
      ["p5", "p7"],
      ["p6", "p8"],
    ]);
    expect(second.matches.map((m) => m.order)).toEqual([5, 6, 7, 8]);
  });

  it("évite un rematch quand le groupe de score l'imposerait", () => {
    // 4 participants, 3 rondes : à la 3e ronde, chacun n'a plus qu'un adversaire possible.
    const input = playSwiss(4, { ...options, rounds: 3 });
    const seen = new Set<string>();
    for (const round of input.rounds) {
      for (const { participants } of round.matches) {
        const key = [...participants].sort().join("-");
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
    expect(seen.size).toBe(6);
  });

  it("attend tous les résultats de la ronde précédente", () => {
    const participants = seeded(4);
    const first = unwrap(pairSwissRound({ participants, rounds: [], results: {}, options }));
    expect(pairSwissRound({ participants, rounds: [first], results: {}, options })).toEqual({
      ok: false,
      error: { code: "ROUND_NOT_COMPLETE", matchId: "R1-M1" },
    });
  });

  it("refuse une ronde de plus que prévu", () => {
    expect(pairSwissRound(playSwiss(4))).toEqual({
      ok: false,
      error: { code: "SWISS_COMPLETE" },
    });
  });

  it("refuse un nombre de rondes impossible", () => {
    for (const rounds of [0, 1.5, 8]) {
      expect(
        pairSwissRound({
          participants: seeded(8),
          rounds: [],
          results: {},
          options: { ...options, rounds },
        }),
      ).toEqual({ ok: false, error: { code: "INVALID_ROUND_COUNT" } });
    }
  });

  it.each([
    [[{ participantId: "a", seed: 1 }], "NOT_ENOUGH_PARTICIPANTS"],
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
  ] as const)("refuse des participants invalides (%j → %s)", (participants, code) => {
    expect(pairSwissRound({ participants, rounds: [], results: {}, options })).toEqual({
      ok: false,
      error: { code },
    });
  });

  it("refuse des rondes incohérentes", () => {
    const participants = seeded(4);
    const round = (n: number, pairs: [string, string][], bye: string | null = null) => ({
      round: n,
      bye,
      matches: pairs.map((participants, i) => ({
        id: `R${n}-M${i + 1}`,
        round: n,
        order: i + 1,
        participants,
      })),
    });
    for (const rounds of [
      [round(2, [["p1", "p2"]])],
      [round(1, [["p1", "p9"]])],
      [
        round(1, [
          ["p1", "p2"],
          ["p2", "p3"],
        ]),
      ],
      [round(1, [["p1", "p2"]], "p1")],
    ]) {
      expect(pairSwissRound({ participants, rounds, results: {}, options })).toEqual({
        ok: false,
        error: { code: "INVALID_ROUNDS" },
      });
    }
  });
});

describe("rankSwiss", () => {
  it("classe par points, puis Buchholz, et donne les points de victoire à l'exempt", () => {
    const input = playSwiss(5);
    const { standings, completed, roundsCompleted, totalRounds } = unwrap(rankSwiss(input));
    expect([completed, roundsCompleted, totalRounds]).toEqual([true, 3, 3]);
    expect(standings[0]).toMatchObject({ participantId: "p1", rank: 1, points: 9, wins: 3 });
    expect(standings.reduce((total, s) => total + s.byes, 0)).toBe(3);
    for (const standing of standings) {
      expect(standing.played + standing.byes).toBe(3);
      expect(standing.points).toBe(3 * (standing.wins + standing.byes));
    }
  });

  it("utilise les points d'exempt configurés", () => {
    const input = playSwiss(3, { ...options, byePoints: 1 });
    const { standings } = unwrap(rankSwiss(input));
    const total = standings.reduce((sum, s) => sum + s.points, 0);
    // 2 rondes : 2 matchs gagnés (3 points chacun) et 2 exempts (1 point chacun).
    expect(total).toBe(2 * 3 + 2 * 1);
  });

  it("n'est pas terminé tant que des résultats manquent", () => {
    const participants = seeded(4);
    const first = unwrap(pairSwissRound({ participants, rounds: [], results: {}, options }));
    const ranking = unwrap(rankSwiss({ participants, rounds: [first], results: {}, options }));
    expect([ranking.completed, ranking.roundsCompleted]).toEqual([false, 0]);
    expect(ranking.standings.every((s) => s.points === 0 && s.played === 0)).toBe(true);
  });

  it.each([
    [{ "R9-M1": { type: "FORFEIT", forfeitedBy: "p1" } }, "UNKNOWN_MATCH", "R9-M1"],
    [{ "R1-M1": { type: "FORFEIT", forfeitedBy: "p2" } }, "RESULT_MISMATCH", "R1-M1"],
    [{ "R1-M1": { type: "PLAYED", games: { p1: 2, p3: 1.5 } } }, "INVALID_RESULT", "R1-M1"],
  ] as const)("refuse un résultat invalide (%j → %s)", (results, code, matchId) => {
    const participants = seeded(4);
    const first = unwrap(pairSwissRound({ participants, rounds: [], results: {}, options }));
    expect(rankSwiss({ participants, rounds: [first], results, options })).toEqual({
      ok: false,
      error: { code, matchId },
    });
  });
});

describe("propriétés", () => {
  const scenario = fc.record({
    count: fc.integer({ min: 2, max: 40 }),
    seed: fc.integer(),
    extraRounds: fc.integer({ min: 0, max: 2 }),
  });

  /** Comme `playSwiss`, mais s'arrête proprement si une ronde ne peut pas être appariée. */
  function playUntilBlocked(count: number, rounds: number, seed: number) {
    const participants = seeded(count);
    const swissOptions = { ...options, rounds };
    const played: SwissRound[] = [];
    const results: Record<string, SwissResult> = {};
    const decide = randomOutcomes(seed);
    for (let r = 0; r < rounds; r++) {
      const next = pairSwissRound({
        participants,
        rounds: played,
        results,
        options: swissOptions,
      });
      if (!next.ok) return { rounds: played, error: next.error.code };
      played.push(next.value);
      for (const match of next.value.matches) results[match.id] = decide(...match.participants);
    }
    return { rounds: played, error: null };
  }

  it("chaque ronde place chacun une fois, sans rematch ni second exempt", () => {
    fc.assert(
      fc.property(scenario, ({ count, seed, extraRounds }) => {
        const rounds = Math.min(defaultSwissRounds(count) + extraRounds, maxSwissRounds(count));
        const played = playUntilBlocked(count, rounds, seed);

        // Avec le nombre de rondes par défaut, l'appariement réussit toujours. Au-delà, le
        // moteur peut refuser une ronde, mais seulement avec NO_VALID_PAIRING.
        if (rounds === defaultSwissRounds(count)) expect(played.error).toBeNull();
        if (played.error !== null) expect(played.error).toBe("NO_VALID_PAIRING");
        else expect(played.rounds).toHaveLength(rounds);

        const pairs = new Set<string>();
        const byes = new Set<string>();
        for (const round of played.rounds) {
          const present = round.matches.flatMap((m) => [...m.participants]);
          if (round.bye !== null) {
            expect(byes.has(round.bye)).toBe(false);
            byes.add(round.bye);
            present.push(round.bye);
          }
          expect(round.bye === null).toBe(count % 2 === 0);
          expect(new Set(present).size).toBe(count);
          for (const { participants } of round.matches) {
            const key = [...participants].sort().join("-");
            expect(pairs.has(key)).toBe(false);
            pairs.add(key);
          }
        }
      }),
      { numRuns: 300 },
    );
  });

  it("apparie toujours le nombre de rondes par défaut, jusqu'à 128 participants", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 128 }), fc.integer(), (count, seed) => {
        const played = playUntilBlocked(count, defaultSwissRounds(count), seed);
        expect(played.error).toBeNull();
      }),
      { numRuns: 300 },
    );
  });

  it("le Buchholz est la somme des points des adversaires", () => {
    fc.assert(
      fc.property(scenario, ({ count, seed }) => {
        const input = playSwiss(count, options, randomOutcomes(seed));
        const { standings } = unwrap(rankSwiss(input));
        const points = new Map(standings.map((s) => [s.participantId, s.points]));
        for (const standing of standings) {
          if (standing.tiebreaks.BUCHHOLZ === undefined) continue;
          const expected = standing.opponents.reduce((sum, id) => sum + (points.get(id) ?? 0), 0);
          expect(standing.tiebreaks.BUCHHOLZ).toBe(expected);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("l'appariement est reproductible", () => {
    fc.assert(
      fc.property(scenario, ({ count, seed }) => {
        const first = playSwiss(count, options, randomOutcomes(seed));
        const second = playSwiss(count, options, randomOutcomes(seed));
        expect(second.rounds).toEqual(first.rounds);
      }),
      { numRuns: 50 },
    );
  });

  it("à chaque ronde, la 1re table oppose deux des mieux classés", () => {
    fc.assert(
      fc.property(scenario, ({ count, seed }) => {
        const input = playSwiss(count, options, randomOutcomes(seed));
        for (let r = 1; r < input.rounds.length; r++) {
          const rounds = input.rounds.slice(0, r);
          const ids = new Set(rounds.flatMap((round) => round.matches.map((m) => m.id)));
          const results = Object.fromEntries(
            Object.entries(input.results).filter(([id]) => ids.has(id)),
          );
          const before = { ...input, rounds, results };
          const { standings } = unwrap(rankSwiss(before));
          const top = input.rounds[r]?.matches[0]?.participants[0];
          const leaders = standings.filter((s) => s.points === standings[0]?.points);
          const byeTaker = input.rounds[r]?.bye;
          const eligible = leaders.filter((s) => s.participantId !== byeTaker);
          if (eligible.length > 0) {
            expect(eligible.map((s) => s.participantId)).toContain(top);
          }
        }
      }),
      { numRuns: 50 },
    );
  });
});
