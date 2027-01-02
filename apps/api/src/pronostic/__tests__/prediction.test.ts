import { describe, expect, it } from "vitest";
import { MatchStatut, TournoiFormat } from "@prisma/client";
import { scorePredictions } from "@epickem/engine";
import { accepteLesPronostics, verifierPrediction } from "../prediction.js";

const match = (bestOf: number, format: TournoiFormat = TournoiFormat.SINGLE_ELIMINATION) => ({
  format,
  bestOf,
  participants: ["a", "b"] as const,
});

describe("verifierPrediction", () => {
  it.each([
    [1, 1, 0],
    [3, 2, 0],
    [3, 2, 1],
    [5, 3, 0],
    [5, 3, 2],
  ])("accepte en BO%i un score de %i-%i", (bestOf, a, b) => {
    expect(verifierPrediction({ gagnantId: "a", score: { a, b } }, match(bestOf))).toBeNull();
  });

  it.each([
    ["dépasse la majorité", 1, 2, 0],
    ["dépasse la majorité", 3, 3, 0],
    ["n'atteint pas la majorité", 3, 1, 0],
    ["n'atteint pas la majorité", 5, 2, 1],
    ["donne l'avantage au perdant", 3, 1, 2],
    ["est à égalité", 3, 1, 1],
  ])("refuse un score qui %s (BO%i, %i-%i)", (_cas, bestOf, a, b) => {
    expect(verifierPrediction({ gagnantId: "a", score: { a, b } }, match(bestOf))).toMatchObject({
      champ: "score",
    });
  });

  it("accepte un vainqueur sans score", () => {
    expect(verifierPrediction({ gagnantId: "b", score: null }, match(3))).toBeNull();
  });

  it("refuse un vainqueur ou un score qui vise un autre match", () => {
    expect(verifierPrediction({ gagnantId: "z", score: null }, match(3))).toMatchObject({
      champ: "gagnantPredictionId",
    });
    expect(verifierPrediction({ gagnantId: "a", score: { a: 2, z: 0 } }, match(3))).toMatchObject({
      champ: "score",
    });
  });

  it("n'accepte un nul qu'en poules et en ronde suisse", () => {
    const nul = { gagnantId: null, score: { a: 1, b: 1 } };
    expect(verifierPrediction(nul, match(3, TournoiFormat.GROUP_STAGE))).toBeNull();
    expect(verifierPrediction(nul, match(3, TournoiFormat.SWISS))).toBeNull();
    for (const format of [TournoiFormat.SINGLE_ELIMINATION, TournoiFormat.DOUBLE_ELIMINATION]) {
      expect(verifierPrediction(nul, match(3, format))).toMatchObject({
        champ: "gagnantPredictionId",
      });
    }
  });

  it("tient compte des manches nulles en poules, sans dépasser le nombre de manches", () => {
    const poules = match(3, TournoiFormat.GROUP_STAGE);
    expect(verifierPrediction({ gagnantId: "a", score: { a: 1, b: 0 } }, poules)).toBeNull();
    expect(verifierPrediction({ gagnantId: null, score: { a: 2, b: 2 } }, poules)).not.toBeNull();
  });

  it("n'accepte que des scores que le barème du moteur accepte aussi", () => {
    const manches = [0, 1, 2, 3];
    for (const format of [TournoiFormat.SINGLE_ELIMINATION, TournoiFormat.GROUP_STAGE]) {
      for (const bestOf of [1, 3, 5]) {
        for (const gagnantId of ["a", "b", null]) {
          for (const a of manches) {
            for (const b of manches) {
              if (verifierPrediction({ gagnantId, score: { a, b } }, match(bestOf, format)))
                continue;
              const calcul = scorePredictions(
                [{ id: "p", predictorId: "u", matchId: "m", winner: gagnantId, games: { a, b } }],
                [],
              );
              expect(calcul.ok).toBe(true);
            }
          }
        }
      }
    }
  });
});

describe("accepteLesPronostics", () => {
  const maintenant = new Date("2026-12-30T12:00:00Z");
  const avant = new Date("2026-12-30T11:59:59Z");
  const apres = new Date("2026-12-30T12:00:01Z");

  it("est ouvert avant l'heure du match, ou sans horaire", () => {
    const statut = MatchStatut.SCHEDULED;
    expect(accepteLesPronostics({ statut, commenceAt: apres }, maintenant)).toBe(true);
    expect(accepteLesPronostics({ statut, commenceAt: null }, maintenant)).toBe(true);
  });

  it("ferme à l'heure du match, même s'il n'est pas encore passé LIVE", () => {
    const statut = MatchStatut.SCHEDULED;
    expect(accepteLesPronostics({ statut, commenceAt: avant }, maintenant)).toBe(false);
    expect(accepteLesPronostics({ statut, commenceAt: maintenant }, maintenant)).toBe(false);
  });

  it("est fermé pour tout autre statut que SCHEDULED", () => {
    for (const statut of Object.values(MatchStatut)) {
      if (statut === MatchStatut.SCHEDULED) continue;
      expect(accepteLesPronostics({ statut, commenceAt: apres }, maintenant)).toBe(false);
    }
  });
});
