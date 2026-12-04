import { describe, expect, it } from "vitest";
import {
  generateFfa,
  rankFfa,
  type FfaGameResult,
  type FfaOptions,
  type FfaRankingOptions,
  type FfaStage,
} from "./ffa.ts";
import type { SeededParticipant } from "./seeding.ts";

function seeded(count: number): SeededParticipant[] {
  return Array.from({ length: count }, (_, i) => ({ participantId: `p${i + 1}`, seed: i + 1 }));
}

function generate(count: number, options: FfaOptions): FfaStage {
  const result = generateFfa(seeded(count), options);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

/** Manche dont les places suivent l'ordre donné : le premier est 1er, etc. */
function game(order: string[], bonus?: Record<string, number>): FfaGameResult {
  return {
    placements: Object.fromEntries(order.map((id, i) => [id, i + 1])),
    ...(bonus === undefined ? {} : { bonus }),
  };
}

const points: FfaRankingOptions = { placementPoints: [10, 6, 4, 2] };

describe("generateFfa", () => {
  it("répartit les participants en lobbies de K au plus, par serpentin", () => {
    const stage = generate(10, { lobbySize: 4, games: 3 });
    expect(stage.games).toBe(3);
    expect(stage.lobbies.map((l) => [l.id, l.participants.map((p) => p.seed)])).toEqual([
      ["L1", [1, 6, 7]],
      ["L2", [2, 5, 8]],
      ["L3", [3, 4, 9, 10]],
    ]);
  });

  it.each([
    [2, 2, [2]],
    [8, 8, [8]],
    [9, 8, [5, 4]],
    [20, 6, [5, 5, 5, 5]],
    [100, 20, [20, 20, 20, 20, 20]],
    [101, 20, [17, 17, 17, 17, 17, 16]],
  ])("%i participants en lobbies de %i au plus", (count, lobbySize, sizes) => {
    const stage = generate(count, { lobbySize, games: 1 });
    expect(stage.lobbies.map((l) => l.participants.length).sort((a, b) => b - a)).toEqual(sizes);
    expect(stage.lobbies.flatMap((l) => l.participants)).toHaveLength(count);
  });

  it.each([
    [seeded(1), { lobbySize: 4, games: 1 }, "NOT_ENOUGH_PARTICIPANTS"],
    [seeded(3), { lobbySize: 2, games: 1 }, "NOT_ENOUGH_PARTICIPANTS"],
    [seeded(8), { lobbySize: 1, games: 1 }, "INVALID_LOBBY_SIZE"],
    [seeded(8), { lobbySize: 4.5, games: 1 }, "INVALID_LOBBY_SIZE"],
    [seeded(8), { lobbySize: 4, games: 0 }, "INVALID_GAME_COUNT"],
    [
      [
        { participantId: "a", seed: 1 },
        { participantId: "a", seed: 2 },
      ],
      { lobbySize: 4, games: 1 },
      "DUPLICATE_PARTICIPANT",
    ],
    [
      [
        { participantId: "a", seed: 1 },
        { participantId: "b", seed: 3 },
      ],
      { lobbySize: 4, games: 1 },
      "INVALID_SEEDS",
    ],
  ] as const)("refuse une entrée invalide (%j, %j → %s)", (participants, options, error) => {
    expect(generateFfa(participants, options)).toEqual({ ok: false, error });
  });
});

describe("rankFfa", () => {
  const stage = generate(4, { lobbySize: 4, games: 3 });

  it("cumule les points de placement et les bonus sur les manches", () => {
    const ranking = rankFfa(
      stage,
      {
        L1: [
          game(["p1", "p2", "p3", "p4"], { p1: 3, p3: 1 }),
          game(["p2", "p1", "p4", "p3"]),
          game(["p1", "p3", "p2", "p4"], { p4: 5 }),
        ],
      },
      points,
    );
    if (!ranking.ok) throw new Error(ranking.error.code);
    const lobby = ranking.value.lobbies[0];
    expect(lobby).toMatchObject({ lobby: 1, gamesPlayed: 3, completed: true });
    expect(
      lobby?.standings.map(({ participantId, rank, points: total, bonus, placements, wins }) => ({
        participantId,
        rank,
        total,
        bonus,
        placements,
        wins,
      })),
    ).toEqual([
      { participantId: "p1", rank: 1, total: 29, bonus: 3, placements: [1, 2, 1], wins: 2 },
      { participantId: "p2", rank: 2, total: 20, bonus: 0, placements: [2, 1, 3], wins: 1 },
      { participantId: "p3", rank: 3, total: 13, bonus: 1, placements: [3, 4, 2], wins: 0 },
      { participantId: "p4", rank: 4, total: 13, bonus: 5, placements: [4, 3, 4], wins: 0 },
    ]);
    expect(ranking.value.completed).toBe(true);
  });

  it("donne 0 point aux places au-delà du barème", () => {
    const big = generate(6, { lobbySize: 6, games: 1 });
    const ranking = rankFfa(big, { L1: [game(["p1", "p2", "p3", "p4", "p5", "p6"])] }, points);
    if (!ranking.ok) throw new Error(ranking.error.code);
    expect(ranking.value.lobbies[0]?.standings.map((s) => s.points)).toEqual([10, 6, 4, 2, 0, 0]);
    // p5 et p6 sont à 0 point ; le départage par défaut (COUNTBACK) place p5, 5e, devant.
    expect(ranking.value.lobbies[0]?.standings.map((s) => s.rank)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("accepte des ex aequo dans une manche", () => {
    const ranking = rankFfa(
      stage,
      { L1: [{ placements: { p1: 1, p2: 2, p3: 2, p4: 4 } }] },
      points,
    );
    if (!ranking.ok) throw new Error(ranking.error.code);
    expect(ranking.value.lobbies[0]?.standings.map((s) => [s.participantId, s.points])).toEqual([
      ["p1", 10],
      ["p2", 6],
      ["p3", 6],
      ["p4", 2],
    ]);
  });

  describe("départage", () => {
    // p1 et p2 finissent à 20 points chacun, de façons différentes ; p3 est 1er avec 22.
    const results = {
      L1: [
        game(["p1", "p3", "p2", "p4"]), // p1 10, p2 4
        game(["p2", "p3", "p1", "p4"]), // p1 4, p2 10
        game(["p3", "p1", "p2", "p4"], { p2: 2 }), // p1 6 + 0, p2 4 + 2
      ],
    };
    const order = (tiebreakers: FfaRankingOptions["tiebreakers"]) => {
      const ranking = rankFfa(stage, results, { ...points, tiebreakers });
      if (!ranking.ok) throw new Error(ranking.error.code);
      return ranking.value.lobbies[0]?.standings.map((s) => [s.participantId, s.rank]);
    };

    it("laisse ex aequo sans critère qui les sépare", () => {
      expect(order(["WINS"])).toEqual([
        ["p3", 1],
        ["p1", 2],
        ["p2", 2],
        ["p4", 4],
      ]);
    });

    it("COUNTBACK compare les 1res places, puis les 2es", () => {
      // Une victoire chacun ; p1 a une 2e place, p2 aucune.
      expect(order(["COUNTBACK"])?.slice(1, 3)).toEqual([
        ["p1", 2],
        ["p2", 3],
      ]);
    });

    it("LAST_GAME favorise la meilleure place à la dernière manche", () => {
      expect(order(["LAST_GAME"])?.slice(1, 3)).toEqual([
        ["p1", 2],
        ["p2", 3],
      ]);
    });

    it("BONUS favorise le plus de points bonus", () => {
      expect(order(["BONUS"])?.slice(1, 3)).toEqual([
        ["p2", 2],
        ["p1", 3],
      ]);
    });

    it("SEED favorise le meilleur seed", () => {
      expect(order(["SEED"])?.slice(1, 3)).toEqual([
        ["p1", 2],
        ["p2", 3],
      ]);
    });

    it("applique WINS, COUNTBACK puis LAST_GAME par défaut", () => {
      expect(order(undefined)?.slice(1, 3)).toEqual([
        ["p1", 2],
        ["p2", 3],
      ]);
    });
  });

  it("classe chaque lobby, et tous les participants ensemble", () => {
    const two = generate(6, { lobbySize: 3, games: 2 });
    // L1 = p1, p4, p5 ; L2 = p2, p3, p6.
    const ranking = rankFfa(
      two,
      {
        L1: [game(["p5", "p1", "p4"]), game(["p5", "p4", "p1"])],
        L2: [game(["p2", "p3", "p6"])],
      },
      points,
    );
    if (!ranking.ok) throw new Error(ranking.error.code);
    expect(ranking.value.lobbies.map((l) => [l.lobby, l.gamesPlayed, l.completed])).toEqual([
      [1, 2, true],
      [2, 1, false],
    ]);
    expect(ranking.value.completed).toBe(false);
    expect(ranking.value.lobbies[0]?.standings[0]).toMatchObject({ participantId: "p5", lobby: 1 });
    // À 10 points : p2 a une victoire ; entre p1 et p4, la dernière manche départage.
    expect(ranking.value.overall.map((s) => [s.participantId, s.points])).toEqual([
      ["p5", 20],
      ["p2", 10],
      ["p4", 10],
      ["p1", 10],
      ["p3", 6],
      ["p6", 4],
    ]);
  });

  it("classe à 0 point, ex aequo, un lobby sans résultat", () => {
    const ranking = rankFfa(stage, {}, points);
    if (!ranking.ok) throw new Error(ranking.error.code);
    expect(ranking.value.lobbies[0]?.standings.every((s) => s.rank === 1)).toBe(true);
    expect(ranking.value.lobbies[0]?.standings.map((s) => s.participantId)).toEqual([
      "p1",
      "p2",
      "p3",
      "p4",
    ]);
  });

  it.each([
    [{ L9: [] }, "UNKNOWN_MATCH", { matchId: "L9" }],
    [
      {
        L1: [
          game(["p1", "p2", "p3", "p4"]),
          game(["p1", "p2", "p3", "p4"]),
          game(["p1", "p2", "p3", "p4"]),
          game(["p1", "p2", "p3", "p4"]),
        ],
      },
      "TOO_MANY_GAMES",
      { matchId: "L1" },
    ],
    [{ L1: [game(["p1", "p2", "p3"])] }, "RESULT_MISMATCH", { matchId: "L1", game: 1 }],
    [{ L1: [game(["p1", "p2", "p3", "p9"])] }, "RESULT_MISMATCH", { matchId: "L1", game: 1 }],
    [
      { L1: [game(["p1", "p2", "p3", "p4"], { p9: 1 })] },
      "RESULT_MISMATCH",
      { matchId: "L1", game: 1 },
    ],
    [
      { L1: [game(["p1", "p2", "p3", "p4"]), { placements: { p1: 1, p2: 1, p3: 2, p4: 4 } }] },
      "INVALID_PLACEMENT",
      { matchId: "L1", game: 2 },
    ],
    [
      { L1: [{ placements: { p1: 1, p2: 2, p3: 3, p4: 5 } }] },
      "INVALID_PLACEMENT",
      { matchId: "L1", game: 1 },
    ],
    [
      { L1: [{ placements: { p1: 1, p2: 2, p3: 3, p4: 3.5 } }] },
      "INVALID_PLACEMENT",
      { matchId: "L1", game: 1 },
    ],
    [
      { L1: [game(["p1", "p2", "p3", "p4"], { p1: Number.NaN })] },
      "INVALID_NUMBER",
      { matchId: "L1", game: 1 },
    ],
  ] as const)("refuse des résultats invalides (%j → %s)", (results, code, where) => {
    expect(rankFfa(stage, results, points)).toEqual({ ok: false, error: { code, ...where } });
  });

  it("refuse une configuration invalide", () => {
    expect(rankFfa(stage, {}, { ...points, tiebreakers: ["WINS", "WINS"] })).toEqual({
      ok: false,
      error: { code: "DUPLICATE_CRITERION" },
    });
    expect(rankFfa(stage, {}, { placementPoints: [10, Number.POSITIVE_INFINITY] })).toEqual({
      ok: false,
      error: { code: "INVALID_NUMBER" },
    });
  });
});
