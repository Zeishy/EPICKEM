import { describe, expect, it } from "vitest";
import {
  DEFAULT_PREDICTION_SCORING,
  diffPredictionScores,
  pointsForRound,
  scorePredictions,
  type MatchOutcome,
  type MatchPrediction,
  type PredictionScoring,
} from "./prediction-scoring.ts";
import type { SeededParticipant } from "./seeding.ts";
import {
  computeSingleEliminationState,
  generateSingleElimination,
  type EliminationResult,
  type SingleEliminationBracket,
} from "./single-elimination.ts";

function unwrap<T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const scoring: PredictionScoring = { winner: [10, 20, 40], exactScore: [5, 10, 20] };

function outcome(
  matchId: string,
  round: number,
  result: MatchOutcome["result"],
  participants: readonly [string, string] = ["a", "b"],
): MatchOutcome {
  return { matchId, round, participants, result };
}

const played = (a: number, b: number) => ({ type: "PLAYED" as const, games: { a, b } });

function prediction(
  id: string,
  winner: string | null,
  games?: Record<string, number>,
  matchId = "m1",
  predictorId = "u1",
): MatchPrediction {
  return games === undefined
    ? { id, predictorId, matchId, winner }
    : { id, predictorId, matchId, winner, games };
}

function scoreOf(predictions: MatchPrediction[], outcomes: MatchOutcome[], s = scoring) {
  return unwrap(scorePredictions(predictions, outcomes, s));
}

describe("pointsForRound", () => {
  it("applique un nombre à tous les tours", () => {
    expect(pointsForRound(3, 1)).toBe(3);
    expect(pointsForRound(3, 7)).toBe(3);
  });

  it("prend la valeur du tour dans une liste, puis la dernière au-delà", () => {
    expect([1, 2, 3, 4, 5].map((round) => pointsForRound([10, 20, 40], round))).toEqual([
      10, 20, 40, 40, 40,
    ]);
  });
});

describe("scorePredictions", () => {
  it("laisse en attente un pronostic sans résultat", () => {
    const { predictions } = scoreOf(
      [prediction("x", "a"), prediction("y", "a", undefined, "m2")],
      [outcome("m1", 1, null)],
    );
    expect(predictions.map((p) => [p.status, p.points])).toEqual([
      ["PENDING", 0],
      ["PENDING", 0],
    ]);
  });

  it("donne les points du tour pour le bon vainqueur, rien sinon", () => {
    const { predictions } = scoreOf(
      [prediction("x", "a"), prediction("y", "b", undefined, "m1", "u2")],
      [outcome("m1", 1, played(2, 1))],
    );
    expect(predictions.map((p) => [p.status, p.points, p.winnerCorrect])).toEqual([
      ["SCORED", 10, true],
      ["SCORED", 0, false],
    ]);
  });

  it("ajoute le bonus pour le score exact, seulement avec le bon vainqueur", () => {
    const { predictions } = scoreOf(
      [
        prediction("exact", "a", { a: 2, b: 1 }),
        prediction("close", "a", { a: 2, b: 0 }, "m1", "u2"),
        prediction("noScore", "a", undefined, "m1", "u3"),
        prediction("wrong", "b", { a: 1, b: 2 }, "m1", "u4"),
      ],
      [outcome("m1", 1, played(2, 1))],
    );
    expect(predictions.map((p) => [p.predictionId, p.points, p.exactScore])).toEqual([
      ["exact", 15, true],
      ["close", 10, false],
      ["noScore", 10, false],
      ["wrong", 0, false],
    ]);
  });

  it("fait croître les points selon le tour", () => {
    const predictions = [1, 2, 3, 4].map((round) =>
      prediction(`r${round}`, "a", { a: 3, b: 0 }, `m${round}`),
    );
    const outcomes = [1, 2, 3, 4].map((round) => outcome(`m${round}`, round, played(3, 0)));
    expect(scoreOf(predictions, outcomes).predictions.map((p) => p.points)).toEqual([
      15, 30, 60, 60,
    ]);
  });

  it("accepte un barème constant", () => {
    const { predictions } = scoreOf(
      [prediction("x", "a", { a: 2, b: 0 }, "m3")],
      [outcome("m3", 3, played(2, 0))],
      { winner: 3, exactScore: 1 },
    );
    expect(predictions[0]?.points).toBe(4);
  });

  it("traite le match nul comme une réponse", () => {
    const { predictions } = scoreOf(
      [
        prediction("drawExact", null, { a: 1, b: 1 }),
        prediction("draw", null, undefined, "m1", "u2"),
        prediction("win", "a", undefined, "m1", "u3"),
      ],
      [outcome("m1", 1, played(1, 1))],
    );
    expect(predictions.map((p) => p.points)).toEqual([15, 10, 0]);
  });

  it("ne donne aucun point quand le vainqueur prédit n'est pas dans le match (arbre complet)", () => {
    const { predictions } = scoreOf(
      [prediction("x", "c", { c: 2, a: 0 }, "m2")],
      [outcome("m2", 2, played(2, 0))],
    );
    expect(predictions[0]).toMatchObject({ status: "SCORED", points: 0, winnerCorrect: false });
  });

  describe("forfait", () => {
    const forfeit = outcome("m1", 2, { type: "FORFEIT", forfeitedBy: "b" });
    const predictions = [
      prediction("x", "a", { a: 2, b: 0 }),
      prediction("y", "b", undefined, "m1", "u2"),
    ];

    it("compte le vainqueur par défaut, sans bonus de score", () => {
      expect(
        scoreOf(predictions, [forfeit]).predictions.map((p) => [p.status, p.points, p.exactScore]),
      ).toEqual([
        ["SCORED", 20, false],
        ["SCORED", 0, false],
      ]);
    });

    it("annule les pronostics avec forfeit: CANCEL", () => {
      const result = scoreOf(predictions, [forfeit], { ...scoring, forfeit: "CANCEL" });
      expect(result.predictions.map((p) => [p.status, p.points])).toEqual([
        ["CANCELED", 0],
        ["CANCELED", 0],
      ]);
      expect(result.totals.every((t) => t.scored === 0)).toBe(true);
    });
  });

  it("totalise par pronostiqueur, par points décroissants puis par identifiant", () => {
    const outcomes = [outcome("m1", 1, played(2, 0)), outcome("m2", 2, played(0, 2))];
    const { totals } = scoreOf(
      [
        prediction("1", "a", { a: 2, b: 0 }, "m1", "zoe"),
        prediction("2", "b", undefined, "m2", "zoe"),
        prediction("3", "a", undefined, "m1", "bob"),
        prediction("4", "a", undefined, "m2", "bob"),
        prediction("5", "b", undefined, "m1", "amy"),
        prediction("6", "a", undefined, "m1", "eve"),
        prediction("7", "a", undefined, "m3", "eve"),
      ],
      outcomes,
    );
    expect(totals).toEqual([
      { predictorId: "zoe", points: 35, scored: 2, correctWinners: 2, exactScores: 1 },
      { predictorId: "bob", points: 10, scored: 2, correctWinners: 1, exactScores: 0 },
      { predictorId: "eve", points: 10, scored: 1, correctWinners: 1, exactScores: 0 },
      { predictorId: "amy", points: 0, scored: 1, correctWinners: 0, exactScores: 0 },
    ]);
  });

  it("utilise le barème par défaut : points doublés à chaque tour", () => {
    const predictions = [1, 2, 3].map((round) =>
      prediction(`r${round}`, "a", { a: 2, b: 0 }, `m${round}`),
    );
    const outcomes = [1, 2, 3].map((round) => outcome(`m${round}`, round, played(2, 0)));
    const { predictions: scores } = unwrap(scorePredictions(predictions, outcomes));
    expect(scores.map((p) => p.points)).toEqual([15, 30, 60]);
    expect(DEFAULT_PREDICTION_SCORING.forfeit).toBe("COUNT");
  });

  it("est idempotent et ne dépend pas de l'ordre des résultats", () => {
    const predictions = [
      prediction("x", "a", { a: 2, b: 1 }),
      prediction("y", "b", undefined, "m2"),
    ];
    const outcomes = [outcome("m1", 1, played(2, 1)), outcome("m2", 2, played(0, 2))];
    const first = scoreOf(predictions, outcomes);
    expect(scoreOf(predictions, outcomes)).toEqual(first);
    expect(scoreOf(predictions, [...outcomes].reverse())).toEqual(first);
  });

  describe("erreurs", () => {
    const ok = [outcome("m1", 1, played(2, 0))];

    it.each([
      ["négatif", { winner: -1, exactScore: 0 }],
      ["non entier", { winner: 1.5, exactScore: 0 }],
      ["liste vide", { winner: [], exactScore: 0 }],
      ["bonus invalide", { winner: 1, exactScore: [1, Number.NaN] }],
    ])("refuse un barème %s", (_, bad) => {
      expect(scorePredictions([], ok, bad)).toEqual({
        ok: false,
        error: { code: "INVALID_SCORING" },
      });
    });

    it("refuse deux résultats pour le même match", () => {
      expect(scorePredictions([], [...ok, ...ok], scoring)).toEqual({
        ok: false,
        error: { code: "DUPLICATE_OUTCOME", matchId: "m1" },
      });
    });

    it.each([
      ["tour 0", outcome("m1", 0, null)],
      ["participants identiques", outcome("m1", 1, null, ["a", "a"])],
      [
        "score sur un autre participant",
        outcome("m1", 1, { type: "PLAYED", games: { a: 2, c: 0 } }),
      ],
      ["score incomplet", outcome("m1", 1, { type: "PLAYED", games: { a: 2 } })],
      ["score négatif", outcome("m1", 1, played(2, -1))],
      ["forfait d'un inconnu", outcome("m1", 1, { type: "FORFEIT", forfeitedBy: "c" })],
    ])("refuse un résultat invalide : %s", (_, bad) => {
      expect(scorePredictions([], [bad], scoring)).toEqual({
        ok: false,
        error: { code: "INVALID_OUTCOME", matchId: "m1" },
      });
    });

    it("refuse deux pronostics de même identifiant ou du même pronostiqueur sur un match", () => {
      expect(
        scorePredictions([prediction("x", "a"), prediction("x", "a", undefined, "m2")], ok),
      ).toEqual({ ok: false, error: { code: "DUPLICATE_PREDICTION", predictionId: "x" } });
      expect(scorePredictions([prediction("x", "a"), prediction("y", "b")], ok)).toEqual({
        ok: false,
        error: { code: "DUPLICATE_PREDICTION", predictionId: "y" },
      });
    });

    it.each([
      ["vainqueur avec moins de manches", prediction("x", "a", { a: 0, b: 2 })],
      ["vainqueur absent du score", prediction("x", "c", { a: 2, b: 0 })],
      ["nul avec un score inégal", prediction("x", null, { a: 2, b: 0 })],
      ["victoire avec un score nul", prediction("x", "a", { a: 1, b: 1 })],
      ["trois participants", prediction("x", "a", { a: 2, b: 0, c: 0 })],
      ["manches non entières", prediction("x", "a", { a: 1.5, b: 0 })],
    ])("refuse un pronostic incohérent : %s", (_, bad) => {
      expect(scorePredictions([bad], ok, scoring)).toEqual({
        ok: false,
        error: { code: "INVALID_PREDICTION", predictionId: "x" },
      });
    });
  });
});

describe("diffPredictionScores", () => {
  it("ne renvoie que les pronostics dont le statut ou les points changent", () => {
    const predictions = [
      prediction("x", "a", { a: 2, b: 1 }),
      prediction("y", "a", undefined, "m1", "u2"),
      prediction("z", "b", undefined, "m2"),
    ];
    const before = scoreOf(predictions, [outcome("m1", 1, played(2, 1))]).predictions;
    const after = scoreOf(predictions, [
      outcome("m1", 1, played(2, 0)),
      outcome("m2", 1, played(0, 2)),
    ]).predictions;
    expect(diffPredictionScores(before, after)).toEqual([
      {
        predictionId: "x",
        predictorId: "u1",
        matchId: "m1",
        previous: { status: "SCORED", points: 15 },
        current: { status: "SCORED", points: 10 },
      },
      {
        predictionId: "z",
        predictorId: "u1",
        matchId: "m2",
        previous: { status: "PENDING", points: 0 },
        current: { status: "SCORED", points: 10 },
      },
    ]);
    expect(diffPredictionScores(after, after)).toEqual([]);
  });

  it("signale un pronostic absent du calcul précédent", () => {
    const after = scoreOf([prediction("x", "a")], [outcome("m1", 1, played(2, 0))]).predictions;
    expect(diffPredictionScores([], after)).toEqual([
      {
        predictionId: "x",
        predictorId: "u1",
        matchId: "m1",
        previous: null,
        current: { status: "SCORED", points: 10 },
      },
    ]);
  });
});

describe("de bout en bout : arbre à élimination simple", () => {
  const participants: SeededParticipant[] = Array.from({ length: 8 }, (_, i) => ({
    participantId: `p${i + 1}`,
    seed: i + 1,
  }));
  const bracket = unwrap(generateSingleElimination(participants));
  const seedOf = (id: string) => Number(id.slice(1));

  /** Joue l'arbre : `pick` désigne le vainqueur de chaque match et son score. */
  function play(
    pick: (a: string, b: string) => { winner: string; loserGames: number },
    upTo = bracket.rounds,
  ): Record<string, EliminationResult> {
    const results: Record<string, EliminationResult> = {};
    for (const match of bracket.matches) {
      if (match.bye || match.round > upTo) continue;
      const state = unwrap(computeSingleEliminationState(bracket, results));
      const [a, b] = state.matches.find((m) => m.id === match.id)?.participants ?? [];
      if (!a || !b) throw new Error(`match ${match.id} incomplet`);
      const { winner, loserGames } = pick(a, b);
      results[match.id] = {
        type: "PLAYED",
        games: { [winner]: 2, [winner === a ? b : a]: loserGames },
      };
    }
    return results;
  }

  /** Pronostic d'arbre complet : le spectateur « joue » l'arbre avec ses propres choix. */
  function bracketPredictions(
    predictorId: string,
    pick: (a: string, b: string) => { winner: string; loserGames: number },
  ): MatchPrediction[] {
    const predicted = play(pick);
    return bracket.matches
      .filter((match) => !match.bye)
      .map((match) => {
        const result = predicted[match.id];
        if (result?.type !== "PLAYED") throw new Error("pronostic incomplet");
        const [winner] = Object.entries(result.games).sort(([, x], [, y]) => y - x)[0] ?? [];
        return {
          id: `${predictorId}-${match.id}`,
          predictorId,
          matchId: match.id,
          winner: winner ?? null,
          games: result.games,
        };
      });
  }

  function outcomesOf(
    tree: SingleEliminationBracket,
    results: Record<string, EliminationResult>,
  ): MatchOutcome[] {
    const state = unwrap(computeSingleEliminationState(tree, results));
    return tree.matches.flatMap((match, i) => {
      const [a, b] = state.matches[i]?.participants ?? [null, null];
      if (match.bye || !a || !b) return [];
      const result = results[match.id];
      return [
        { matchId: match.id, round: match.round, participants: [a, b], result: result ?? null },
      ];
    });
  }

  const favourites = (a: string, b: string) => ({
    winner: seedOf(a) < seedOf(b) ? a : b,
    loserGames: 0,
  });
  const predictions = [
    ...bracketPredictions("fav", favourites),
    // Prédit la surprise p8 contre p1 au premier tour, les favoris ensuite.
    ...bracketPredictions("upset", (a, b) =>
      [a, b].includes("p1") && [a, b].includes("p8")
        ? { winner: "p8", loserGames: 0 }
        : favourites(a, b),
    ),
  ];
  // Réel : favoris partout, sauf p7 qui sort p2 2-1 au premier tour.
  const actual = (a: string, b: string) =>
    [a, b].includes("p2") && [a, b].includes("p7")
      ? { winner: "p7", loserGames: 1 }
      : favourites(a, b);

  it("met à jour les points au fil des résultats et après une correction", () => {
    const totalsAfter = (results: Record<string, EliminationResult>) =>
      unwrap(scorePredictions(predictions, outcomesOf(bracket, results), scoring));

    // Premier tour seulement : 3 bons vainqueurs (10 + 5 de bonus chacun) pour « fav ».
    const round1 = totalsAfter(play(actual, 1));
    expect(round1.totals).toEqual([
      { predictorId: "fav", points: 45, scored: 4, correctWinners: 3, exactScores: 3 },
      { predictorId: "upset", points: 30, scored: 4, correctWinners: 2, exactScores: 2 },
    ]);
    expect(round1.predictions.filter((p) => p.status === "PENDING")).toHaveLength(6);

    // Arbre complet : « fav » a la demi p1-p4 avec le score (30) et le vainqueur de la finale
    // (40), mais pas le bonus : il avait prédit une finale p1-p2, pas p1-p3.
    const finalResults = play(actual);
    const full = totalsAfter(finalResults);
    expect(full.totals).toEqual([
      { predictorId: "fav", points: 115, scored: 7, correctWinners: 5, exactScores: 4 },
      { predictorId: "upset", points: 30, scored: 7, correctWinners: 2, exactScores: 2 },
    ]);

    // Correction du score de la demi p1-p4 (2-1 au lieu de 2-0) : seul le bonus de « fav » saute.
    const semi = outcomesOf(bracket, finalResults).find(
      (o) => o.round === 2 && o.participants.includes("p1"),
    );
    if (!semi) throw new Error("demi-finale introuvable");
    const corrected = totalsAfter({
      ...finalResults,
      [semi.matchId]: { type: "PLAYED", games: { p1: 2, p4: 1 } },
    });
    expect(diffPredictionScores(full.predictions, corrected.predictions)).toEqual([
      {
        predictionId: `fav-${semi.matchId}`,
        predictorId: "fav",
        matchId: semi.matchId,
        previous: { status: "SCORED", points: 30 },
        current: { status: "SCORED", points: 20 },
      },
    ]);
  });
});
