import { describe, expect, it } from "vitest";
import {
  bergerRounds,
  generateGroupStage,
  rankGroups,
  snakeGroups,
  type GroupResult,
  type GroupStage,
  type GroupStageOptions,
} from "./group-stage.ts";
import type { SeededParticipant } from "./seeding.ts";
import type { MatchScoring } from "./tiebreak.ts";

const scoring: MatchScoring = { win: 3, draw: 1, loss: 0 };

function seeded(count: number): SeededParticipant[] {
  return Array.from({ length: count }, (_, i) => ({ participantId: `p${i + 1}`, seed: i + 1 }));
}

function generate(count: number, options: GroupStageOptions): GroupStage {
  const result = generateGroupStage(seeded(count), options);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const seedsOf = (participants: readonly SeededParticipant[]) => participants.map((p) => p.seed);

describe("snakeGroups", () => {
  it("répartit les seeds en serpentin", () => {
    expect(snakeGroups(seeded(9), 3).map(seedsOf)).toEqual([
      [1, 6, 7],
      [2, 5, 8],
      [3, 4, 9],
    ]);
    expect(snakeGroups(seeded(16), 4).map(seedsOf)).toEqual([
      [1, 8, 9, 16],
      [2, 7, 10, 15],
      [3, 6, 11, 14],
      [4, 5, 12, 13],
    ]);
  });

  it("équilibre les poules à un participant près", () => {
    expect(snakeGroups(seeded(10), 3).map(seedsOf)).toEqual([
      [1, 6, 7],
      [2, 5, 8],
      [3, 4, 9, 10],
    ]);
    expect(snakeGroups(seeded(11), 4).map((g) => g.length)).toEqual([3, 3, 3, 2]);
  });

  it("ne dépend pas de l'ordre dans lequel les participants sont fournis", () => {
    expect(snakeGroups(seeded(9).reverse(), 3)).toEqual(snakeGroups(seeded(9), 3));
  });
});

describe("bergerRounds", () => {
  it("suit la table de Berger pour 6 participants", () => {
    const table = bergerRounds(6).map((pairs) =>
      pairs.map(([home, away]) => [(home ?? -1) + 1, (away ?? -1) + 1]),
    );
    expect(table).toEqual([
      [
        [1, 6],
        [2, 5],
        [3, 4],
      ],
      [
        [6, 4],
        [5, 3],
        [1, 2],
      ],
      [
        [2, 6],
        [3, 1],
        [4, 5],
      ],
      [
        [6, 5],
        [1, 4],
        [2, 3],
      ],
      [
        [3, 6],
        [4, 2],
        [5, 1],
      ],
    ]);
  });

  it.each([2, 3, 4, 5, 6, 7, 8, 9, 10, 16])(
    "fait se rencontrer chaque paire une fois, une fois par journée (%i participants)",
    (count) => {
      const rounds = bergerRounds(count);
      expect(rounds).toHaveLength(count % 2 === 0 ? count - 1 : count);

      const pairs = new Set<string>();
      const byes = new Map<number, number>();
      const home = new Array<number>(count).fill(0);
      for (const round of rounds) {
        const seen = new Set<number>();
        for (const [a, b] of round) {
          if (a === null || b === null) {
            const present = (a ?? b) as number;
            byes.set(present, (byes.get(present) ?? 0) + 1);
            seen.add(present);
            continue;
          }
          seen.add(a).add(b);
          home[a] = (home[a] ?? 0) + 1;
          pairs.add([a, b].sort((x, y) => x - y).join("-"));
        }
        expect(seen.size).toBe(count);
      }
      expect(pairs.size).toBe((count * (count - 1)) / 2);
      if (count % 2 === 1) {
        expect([...byes.values()]).toEqual(new Array<number>(count).fill(1));
      }
      // Domicile et extérieur sont équilibrés à un match près.
      for (const h of home) expect(Math.abs(2 * h - (count - 1))).toBeLessThanOrEqual(1);
    },
  );
});

describe("generateGroupStage", () => {
  it("génère 4 poules de 4 et leur calendrier", () => {
    const stage = generate(16, { groupCount: 4 });
    expect(stage.groups.map((g) => seedsOf(g.participants))).toEqual(
      snakeGroups(seeded(16), 4).map(seedsOf),
    );
    expect(stage.rounds).toBe(3);
    expect(stage.matches).toHaveLength(4 * 6);
    expect(stage.groups.every((g) => g.byes.length === 0)).toBe(true);

    // Journée par journée, poule par poule.
    expect(stage.matches.map((m) => m.order)).toEqual(stage.matches.map((_, i) => i + 1));
    expect(stage.matches.slice(0, 8).every((m) => m.round === 1)).toBe(true);
    expect(stage.matches.slice(0, 3).map((m) => m.id)).toEqual([
      "G1-R1-M1",
      "G1-R1-M2",
      "G2-R1-M1",
    ]);
    expect(stage.matches[0]).toEqual({
      id: "G1-R1-M1",
      group: 1,
      round: 1,
      order: 1,
      participants: ["p1", "p16"],
    });
  });

  it("donne un exempt par journée aux poules impaires", () => {
    const stage = generate(10, { groupCount: 3 });
    expect(stage.groups.map((g) => g.participants.length)).toEqual([3, 3, 4]);
    expect(stage.groups.map((g) => g.rounds)).toEqual([3, 3, 3]);
    expect(stage.matches).toHaveLength(3 + 3 + 6);

    const group = stage.groups[1];
    expect(group?.byes.map((b) => b.round)).toEqual([1, 2, 3]);
    expect(new Set(group?.byes.map((b) => b.participantId))).toEqual(new Set(["p2", "p5", "p8"]));
  });

  it("aligne les poules de tailles différentes sur la plus longue", () => {
    const stage = generate(9, { groupCount: 2 });
    expect(stage.groups.map((g) => [g.participants.length, g.rounds])).toEqual([
      [5, 5],
      [4, 3],
    ]);
    expect(stage.rounds).toBe(5);
    expect(stage.matches.filter((m) => m.round > 3).every((m) => m.group === 1)).toBe(true);
  });

  it("rejoue les journées en aller-retour, domicile et extérieur inversés", () => {
    const single = generate(4, { groupCount: 1 });
    const double = generate(4, { groupCount: 1, legs: 2 });
    expect(double.rounds).toBe(6);
    expect(double.matches).toHaveLength(12);
    for (const match of single.matches) {
      const back = double.matches.find(
        (m) => m.round === match.round + 3 && m.id.endsWith(match.id.slice(-3)),
      );
      expect(back?.participants).toEqual([match.participants[1], match.participants[0]]);
    }
  });

  it.each([
    [seeded(3), { groupCount: 2 }, "NOT_ENOUGH_PARTICIPANTS"],
    [seeded(1), { groupCount: 1 }, "NOT_ENOUGH_PARTICIPANTS"],
    [seeded(8), { groupCount: 0 }, "INVALID_GROUP_COUNT"],
    [seeded(8), { groupCount: 1.5 }, "INVALID_GROUP_COUNT"],
    [
      [
        { participantId: "a", seed: 1 },
        { participantId: "a", seed: 2 },
      ],
      { groupCount: 1 },
      "DUPLICATE_PARTICIPANT",
    ],
    [
      [
        { participantId: "a", seed: 1 },
        { participantId: "b", seed: 3 },
      ],
      { groupCount: 1 },
      "INVALID_SEEDS",
    ],
  ] as const)("refuse une entrée invalide (%j, %j → %s)", (participants, options, error) => {
    expect(generateGroupStage(participants, options)).toEqual({ ok: false, error });
  });
});

describe("rankGroups", () => {
  /** Poule de 4 : p1, p4, p5, p8 (seeds 1, 4, 5, 8 sur 2 poules). */
  const stage = generate(8, { groupCount: 2 });

  function resultsFor(winners: Record<string, GroupResult | string>): Record<string, GroupResult> {
    const results: Record<string, GroupResult> = {};
    for (const match of stage.matches) {
      const key = match.participants.join("-");
      const value = winners[key];
      if (value === undefined) continue;
      if (typeof value !== "string") {
        results[match.id] = value;
        continue;
      }
      const loser = match.participants.find((p) => p !== value) ?? "";
      results[match.id] = { type: "PLAYED", games: { [value]: 2, [loser]: 0 } };
    }
    return results;
  }

  const firstGroupMatches = () =>
    Object.fromEntries(
      stage.matches.filter((m) => m.group === 1).map((m) => [m.participants.join("-"), m]),
    );

  it("classe une poule avec le barème et compte victoires, nuls et défaites", () => {
    // Le meilleur seed gagne, sauf p5-p8 : match nul.
    const winners: Record<string, GroupResult | string> = {};
    for (const [key, match] of Object.entries(firstGroupMatches())) {
      const [a, b] = match.participants;
      const better = Number(a.slice(1)) < Number(b.slice(1)) ? a : b;
      winners[key] =
        new Set([a, b]).has("p5") && new Set([a, b]).has("p8")
          ? { type: "PLAYED", games: { [a]: 1, [b]: 1 } }
          : better;
    }
    const ranking = rankGroups(stage, resultsFor(winners), { scoring, tiebreakers: [] });
    if (!ranking.ok) throw new Error(ranking.error.code);

    const [group1, group2] = ranking.value;
    expect(group1?.completed).toBe(true);
    expect(group2?.completed).toBe(false);
    expect(
      group1?.standings.map(({ participantId, rank, points, played, wins, draws, losses }) => ({
        participantId,
        rank,
        points,
        played,
        wins,
        draws,
        losses,
      })),
    ).toEqual([
      { participantId: "p1", rank: 1, points: 9, played: 3, wins: 3, draws: 0, losses: 0 },
      { participantId: "p4", rank: 2, points: 6, played: 3, wins: 2, draws: 0, losses: 1 },
      { participantId: "p5", rank: 3, points: 1, played: 3, wins: 0, draws: 1, losses: 2 },
      { participantId: "p8", rank: 3, points: 1, played: 3, wins: 0, draws: 1, losses: 2 },
    ]);
    // Poule 2 sans résultat : tout le monde à 0, ex aequo.
    expect(group2?.standings.every((s) => s.rank === 1 && s.played === 0)).toBe(true);
  });

  it("départage avec les critères configurés", () => {
    // Cycle p1 > p4 > p5 > p1, et tous battent p8 : trois à 6 points.
    const ranking = rankGroups(
      stage,
      resultsFor({
        ...Object.fromEntries(
          Object.entries(firstGroupMatches()).map(([key, match]) => {
            const [a, b] = match.participants;
            const pair = new Set([a, b]);
            const winner = pair.has("p8")
              ? a === "p8"
                ? b
                : a
              : pair.has("p1") && pair.has("p4")
                ? "p1"
                : pair.has("p4") && pair.has("p5")
                  ? "p4"
                  : "p5";
            return [key, winner];
          }),
        ),
      }),
      { scoring, tiebreakers: ["HEAD_TO_HEAD", "SEED"] },
    );
    if (!ranking.ok) throw new Error(ranking.error.code);
    expect(ranking.value[0]?.standings.map((s) => [s.participantId, s.rank, s.points])).toEqual([
      ["p1", 1, 6],
      ["p4", 2, 6],
      ["p5", 3, 6],
      ["p8", 4, 0],
    ]);
  });

  it("compte un forfait comme une défaite 0-1", () => {
    const match = stage.matches.find((m) => m.group === 1);
    if (match === undefined) throw new Error("match manquant");
    const [a, b] = match.participants;
    const ranking = rankGroups(
      stage,
      { [match.id]: { type: "FORFEIT", forfeitedBy: a } },
      { scoring, tiebreakers: ["GAME_DIFFERENCE"] },
    );
    if (!ranking.ok) throw new Error(ranking.error.code);
    const standings = ranking.value[0]?.standings ?? [];
    expect(standings[0]).toMatchObject({ participantId: b, points: 3, wins: 1 });
    // a est à 0 point avec les deux autres, mais derrière eux à la différence de manches.
    expect(standings[3]).toMatchObject({
      participantId: a,
      rank: 4,
      points: 0,
      losses: 1,
      tiebreaks: { GAME_DIFFERENCE: -1 },
    });
  });

  it.each([
    [{ "G9-R1-M1": { type: "FORFEIT", forfeitedBy: "p1" } }, "UNKNOWN_MATCH", "G9-R1-M1"],
    [{ "G1-R1-M1": { type: "FORFEIT", forfeitedBy: "p2" } }, "RESULT_MISMATCH", "G1-R1-M1"],
    [{ "G1-R1-M1": { type: "PLAYED", games: { p1: 2 } } }, "RESULT_MISMATCH", "G1-R1-M1"],
    [{ "G1-R1-M1": { type: "PLAYED", games: { p1: 2, p8: -1 } } }, "INVALID_RESULT", "G1-R1-M1"],
  ] as const)("refuse un résultat invalide (%j → %s)", (results, code, matchId) => {
    expect(rankGroups(stage, results, { scoring, tiebreakers: [] })).toEqual({
      ok: false,
      error: { code, matchId },
    });
  });

  it("remonte les erreurs de configuration du départage", () => {
    expect(rankGroups(stage, {}, { scoring, tiebreakers: ["SEED", "SEED"] })).toEqual({
      ok: false,
      error: { code: "DUPLICATE_CRITERION" },
    });
  });
});
