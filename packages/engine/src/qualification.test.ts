import { describe, expect, it } from "vitest";
import { computeDoubleEliminationState, generateDoubleElimination } from "./double-elimination.ts";
import { generateGroupStage, rankGroups, type GroupResult } from "./group-stage.ts";
import {
  asSingleGroup,
  fromFfaLobbies,
  qualify,
  type QualificationGroup,
  type QualificationOptions,
} from "./qualification.ts";
import type { SeededParticipant } from "./seeding.ts";
import {
  computeSingleEliminationState,
  generateSingleElimination,
  type EliminationResult,
} from "./single-elimination.ts";
import { pairSwissRound, rankSwiss, type SwissResult, type SwissRound } from "./swiss.ts";

function seeded(count: number): SeededParticipant[] {
  return Array.from({ length: count }, (_, i) => ({ participantId: `p${i + 1}`, seed: i + 1 }));
}

function unwrap<T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const seedOf = (id: string) => Number(id.slice(1));
const favourite = (a: string, b: string) => (seedOf(a) < seedOf(b) ? a : b);
const scoring = { win: 3, draw: 1, loss: 0 };

/** Phase de poules jouée jusqu'au bout, le meilleur seed gagnant toujours. */
function playedGroups(count: number, groupCount: number) {
  const stage = unwrap(generateGroupStage(seeded(count), { groupCount }));
  const results: Record<string, GroupResult> = {};
  for (const match of stage.matches) {
    const [a, b] = match.participants;
    const winner = favourite(a, b);
    results[match.id] = { type: "PLAYED", games: { [winner]: 2, [winner === a ? b : a]: 0 } };
  }
  return unwrap(rankGroups(stage, results, { scoring, tiebreakers: ["HEAD_TO_HEAD", "SEED"] }));
}

/** Groupes écrits à la main : `p` = [participant, rang, points?]. */
function groups(...lists: [string, number | null, number?][][]): QualificationGroup[] {
  return lists.map((standings, i) => ({
    group: i + 1,
    standings: standings.map(([participantId, rank, points]) =>
      points === undefined ? { participantId, rank } : { participantId, rank, points },
    ),
  }));
}

describe("qualify", () => {
  it("prend les K premiers de chaque groupe, seedés par rang puis par groupe", () => {
    const result = unwrap(
      qualify(
        groups(
          [
            ["a1", 1],
            ["a2", 2],
            ["a3", 3],
          ],
          [
            ["b1", 1],
            ["b2", 2],
            ["b3", 3],
          ],
        ),
        { perGroup: 2 },
      ),
    );
    expect(result.participants).toEqual([
      { participantId: "a1", seed: 1 },
      { participantId: "b1", seed: 2 },
      { participantId: "a2", seed: 3 },
      { participantId: "b2", seed: 4 },
    ]);
    expect(result.qualified[2]).toEqual({ participantId: "a2", group: 1, rank: 2, seed: 3 });
    expect(result.eliminated).toEqual(["a3", "b3"]);
  });

  it("départage les groupes par les points, à rang égal", () => {
    const result = unwrap(
      qualify(
        groups(
          [
            ["a1", 1, 7],
            ["a2", 2, 4],
          ],
          [
            ["b1", 1, 9],
            ["b2", 2, 6],
          ],
          [
            ["c1", 1, 9],
            ["c2", 2, 3],
          ],
        ),
        { perGroup: 2 },
      ),
    );
    expect(result.participants.map((p) => p.participantId)).toEqual([
      "b1",
      "c1",
      "a1",
      "b2",
      "a2",
      "c2",
    ]);
  });

  it("classe les groupes par numéro, quel que soit l'ordre fourni", () => {
    const [a, b] = groups([["a1", 1]], [["b1", 1]]);
    const result = unwrap(
      qualify(
        [b, a].filter((g) => g !== undefined),
        { perGroup: 1 },
      ),
    );
    expect(result.participants.map((p) => p.participantId)).toEqual(["a1", "b1"]);
  });

  describe("placement croisé", () => {
    it.each([1, 2, 4, 8])(
      "oppose au 1er tour le 1er d'un groupe au 2e d'un autre (%i groupes)",
      (groupCount) => {
        const lists = Array.from({ length: groupCount }, (_, g): [string, number][] => [
          [`g${g + 1}-1`, 1],
          [`g${g + 1}-2`, 2],
          [`g${g + 1}-3`, 3],
        ]);
        const result = unwrap(qualify(groups(...lists), { perGroup: 2, seeding: "CROSS" }));
        const bracket = unwrap(generateSingleElimination(result.participants));
        const groupOf = (id: string) => id.split("-")[0];
        const half = (id: string) => {
          const first = bracket.matches.find(
            (m) =>
              m.round === 1 && m.slots.some((s) => s.type === "SEED" && s.participantId === id),
          );
          return (first?.order ?? 0) <= bracket.size / 4 ? "haut" : "bas";
        };

        for (const match of bracket.matches.filter((m) => m.round === 1)) {
          const [a, b] = match.slots.map((s) => (s.type === "SEED" ? s.participantId : ""));
          if (groupCount > 1) expect(groupOf(a ?? "")).not.toBe(groupOf(b ?? ""));
          // Un 1er contre un 2e.
          expect(new Set([a?.endsWith("-1"), b?.endsWith("-1")])).toEqual(new Set([true, false]));
        }
        // Les deux qualifiés d'un groupe sont dans des moitiés opposées.
        if (groupCount > 1) {
          for (let g = 1; g <= groupCount; g++) {
            expect(half(`g${g}-1`)).not.toBe(half(`g${g}-2`));
          }
        }
      },
    );

    it("donne 1er A contre 2e B et 1er B contre 2e A", () => {
      const result = unwrap(
        qualify(
          groups(
            [
              ["a1", 1],
              ["a2", 2],
            ],
            [
              ["b1", 1],
              ["b2", 2],
            ],
          ),
          { perGroup: 2, seeding: "CROSS" },
        ),
      );
      expect(result.participants).toEqual([
        { participantId: "a1", seed: 1 },
        { participantId: "b1", seed: 2 },
        { participantId: "a2", seed: 3 },
        { participantId: "b2", seed: 4 },
      ]);
    });

    it("refuse un placement croisé inapplicable", () => {
      const three = groups(
        [
          ["a1", 1],
          ["a2", 2],
        ],
        [
          ["b1", 1],
          ["b2", 2],
        ],
        [
          ["c1", 1],
          ["c2", 2],
        ],
      );
      expect(qualify(three, { perGroup: 2, seeding: "CROSS" })).toEqual({
        ok: false,
        error: { code: "CROSS_NOT_APPLICABLE" },
      });
      expect(qualify(three.slice(0, 2), { perGroup: 1, seeding: "CROSS" })).toEqual({
        ok: false,
        error: { code: "CROSS_NOT_APPLICABLE" },
      });
    });
  });

  describe("ex aequo à la limite", () => {
    const tied = groups([
      ["a1", 1],
      ["a2", 2],
      ["a3", 2],
      ["a4", 4],
    ]);

    it("refuse par défaut, pour que l'organisateur tranche", () => {
      expect(qualify(tied, { perGroup: 2 })).toEqual({
        ok: false,
        error: { code: "TIE_AT_CUTOFF", group: 1 },
      });
    });

    it("suit l'ordre du classement avec ORDER", () => {
      const result = unwrap(qualify(tied, { perGroup: 2, tiesAtCutoff: "ORDER" }));
      expect(result.participants.map((p) => p.participantId)).toEqual(["a1", "a2"]);
    });

    it("ne se soucie pas des ex aequo loin de la limite", () => {
      expect(qualify(tied, { perGroup: 3 }).ok).toBe(true);
    });
  });

  it.each<[QualificationGroup[], QualificationOptions, string, number?]>([
    [[], { perGroup: 1 }, "NO_GROUPS"],
    [
      groups([
        ["a", 1],
        ["b", 2],
      ]),
      { perGroup: 0 },
      "INVALID_QUALIFIER_COUNT",
    ],
    [
      groups([
        ["a", 1],
        ["b", 2],
      ]),
      { perGroup: 1.5 },
      "INVALID_QUALIFIER_COUNT",
    ],
    [
      groups([
        ["a", 1],
        ["b", 2],
      ]),
      { perGroup: 3 },
      "INVALID_QUALIFIER_COUNT",
    ],
    [
      groups([
        ["a", 1],
        ["b", 2],
      ]),
      { perGroup: 1 },
      "NOT_ENOUGH_QUALIFIERS",
    ],
    [groups([["a", 1]], [["a", 1]]), { perGroup: 1 }, "DUPLICATE_PARTICIPANT"],
    [
      groups(
        [["a", 1]],
        [
          ["b", 1],
          ["c", null],
        ],
      ),
      { perGroup: 1 },
      "RANKING_INCOMPLETE",
      2,
    ],
  ])("refuse une entrée invalide (%j, %j → %s)", (input, options, code, group) => {
    expect(qualify(input, options)).toEqual({
      ok: false,
      error: group === undefined ? { code } : { code, group },
    });
  });

  it("refuse deux groupes de même numéro", () => {
    const [a] = groups([["a1", 1]]);
    if (a === undefined) throw new Error("groupe manquant");
    expect(
      qualify([a, { group: 1, standings: [{ participantId: "b1", rank: 1 }] }], { perGroup: 1 }),
    ).toEqual({
      ok: false,
      error: { code: "DUPLICATE_PARTICIPANT" },
    });
  });

  it("lit un FFA classé par lobby", () => {
    const lobbies = [
      {
        lobby: 2,
        standings: [
          { participantId: "x", rank: 1, points: 20 },
          { participantId: "y", rank: 2, points: 10 },
        ],
      },
      {
        lobby: 1,
        standings: [
          { participantId: "z", rank: 1, points: 15 },
          { participantId: "w", rank: 2, points: 5 },
        ],
      },
    ];
    const result = unwrap(qualify(fromFfaLobbies(lobbies), { perGroup: 1 }));
    expect(result.qualified).toEqual([
      { participantId: "x", group: 2, rank: 1, seed: 1 },
      { participantId: "z", group: 1, rank: 1, seed: 2 },
    ]);
  });
});

describe("de bout en bout", () => {
  it("poules → double élimination, avec placement croisé", () => {
    // 16 participants en 4 poules : A = 1, 8, 9, 16 ; B = 2, 7, 10, 15 ; C = 3, 6, 11, 14 ;
    // D = 4, 5, 12, 13. Le meilleur seed gagne toujours.
    const rankings = playedGroups(16, 4);
    expect(rankings.every((g) => g.completed)).toBe(true);

    const qualification = unwrap(qualify(rankings, { perGroup: 2, seeding: "CROSS" }));
    expect(qualification.qualified.map((q) => [q.participantId, q.group, q.rank, q.seed])).toEqual([
      ["p1", 1, 1, 1],
      ["p2", 2, 1, 2],
      ["p3", 3, 1, 3],
      ["p4", 4, 1, 4],
      ["p6", 3, 2, 5],
      ["p5", 4, 2, 6],
      ["p8", 1, 2, 7],
      ["p7", 2, 2, 8],
    ]);
    expect(qualification.eliminated).toHaveLength(8);

    const bracket = unwrap(generateDoubleElimination(qualification.participants));
    const firstRound = bracket.matches
      .filter((m) => m.side === "WINNER" && m.round === 1)
      .map((m) => m.slots.map((s) => (s.type === "SEED" ? s.participantId : null)));
    // 1er A - 2e B, 1er D - 2e C, 1er B - 2e A, 1er C - 2e D.
    expect(firstRound).toEqual([
      ["p1", "p7"],
      ["p4", "p6"],
      ["p2", "p8"],
      ["p3", "p5"],
    ]);

    // L'étape suivante se joue normalement jusqu'au bout.
    const results: Record<string, EliminationResult> = {};
    for (;;) {
      const state = unwrap(computeDoubleEliminationState(bracket, results));
      const ready = state.matches.find((m) => m.status === "READY");
      if (ready === undefined) {
        expect(state.champion).toBe("p1");
        break;
      }
      const [a, b] = ready.participants as [string, string];
      const winner = favourite(a, b);
      results[ready.id] = { type: "PLAYED", games: { [winner]: 2, [winner === a ? b : a]: 0 } };
    }
  });

  it("ronde suisse → élimination simple, avec le seeding issu du classement", () => {
    const participants = seeded(16);
    const options = { scoring, tiebreakers: ["BUCHHOLZ", "SEED"] } as const;
    const rounds: SwissRound[] = [];
    const results: Record<string, SwissResult> = {};
    for (let r = 0; r < 4; r++) {
      const round = unwrap(pairSwissRound({ participants, rounds, results, options }));
      rounds.push(round);
      for (const match of round.matches) {
        const [a, b] = match.participants;
        const winner = favourite(a, b);
        results[match.id] = { type: "PLAYED", games: { [winner]: 2, [winner === a ? b : a]: 1 } };
      }
    }
    const ranking = unwrap(rankSwiss({ participants, rounds, results, options }));
    expect(ranking.completed).toBe(true);

    const qualification = unwrap(qualify(asSingleGroup(ranking.standings), { perGroup: 8 }));
    // Les seeds suivent exactement le classement de la ronde suisse.
    expect(qualification.participants.map((p) => p.participantId)).toEqual(
      ranking.standings.slice(0, 8).map((s) => s.participantId),
    );
    expect(qualification.eliminated).toEqual(
      ranking.standings.slice(8).map((s) => s.participantId),
    );

    const bracket = unwrap(generateSingleElimination(qualification.participants));
    const first = bracket.matches[0];
    expect(first?.slots.map((s) => (s.type === "SEED" ? s.seed : null))).toEqual([1, 8]);

    const state = unwrap(computeSingleEliminationState(bracket, {}));
    expect(state.matches.filter((m) => m.status === "READY")).toHaveLength(4);
  });

  it("refuse de qualifier une phase pas terminée", () => {
    const stage = unwrap(generateSingleElimination(seeded(4)));
    const state = unwrap(
      computeSingleEliminationState(stage, {
        "R1-M1": { type: "PLAYED", games: { p1: 2, p4: 0 } },
      }),
    );
    expect(qualify(asSingleGroup(state.placements), { perGroup: 2 })).toEqual({
      ok: false,
      error: { code: "RANKING_INCOMPLETE", group: 1 },
    });
  });
});
