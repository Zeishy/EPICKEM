import { describe, expect, it } from "vitest";
import {
  evaluerMatch,
  normaliserManche,
  premiereMancheEnTrop,
  type EntreeParticipant,
  type MancheJouee,
} from "../manche.js";

const DUEL = ["a", "b"];
const LOBBY = ["a", "b", "c", "d"];
const libre = { interdireNul: false };
const elimination = { interdireNul: true };

/** Une manche d'un duel où `gagnant` bat l'autre. */
const duel = (numero: number, gagnant: "a" | "b" | "nul"): MancheJouee => ({
  numero,
  places:
    gagnant === "nul" ? { a: 1, b: 1 } : { a: gagnant === "a" ? 1 : 2, b: gagnant === "b" ? 1 : 2 },
});

function valeurs(resultat: ReturnType<typeof normaliserManche>) {
  if (!resultat.ok) throw new Error(`${resultat.erreur.code} : ${resultat.erreur.message}`);
  return resultat.valeur;
}

const places = (...p: number[]): EntreeParticipant[] =>
  p.map((placement, i) => ({ participantId: "abcd"[i] ?? "?", placement }));
const scores = (...s: number[]): EntreeParticipant[] =>
  s.map((score, i) => ({ participantId: "abcd"[i] ?? "?", score }));

describe("normaliserManche : les places", () => {
  it("garde les places données", () => {
    expect(valeurs(normaliserManche(DUEL, places(2, 1), libre))).toStrictEqual([
      { participantId: "a", placement: 2, score: null },
      { participantId: "b", placement: 1, score: null },
    ]);
  });

  it("déduit les places des scores : le plus haut score est le mieux placé", () => {
    const resultat = valeurs(normaliserManche(DUEL, scores(13, 9), libre));

    expect(resultat.map((r) => r.placement)).toStrictEqual([1, 2]);
    expect(resultat.map((r) => r.score)).toStrictEqual([13, 9]);
  });

  it("des scores égaux partagent la place : c'est une manche nulle", () => {
    const resultat = valeurs(normaliserManche(DUEL, scores(1, 1), libre));

    expect(resultat.map((r) => r.placement)).toStrictEqual([1, 1]);
  });

  it("un lobby : scores 10, 7, 7, 2 donnent les places 1, 2, 2, 4", () => {
    const resultat = valeurs(normaliserManche(LOBBY, scores(10, 7, 7, 2), libre));

    expect(resultat.map((r) => r.placement)).toStrictEqual([1, 2, 2, 4]);
  });

  it("les places données l'emportent sur les scores : un temps de course, le plus petit gagne", () => {
    const entrees: EntreeParticipant[] = [
      { participantId: "a", placement: 2, score: 95 },
      { participantId: "b", placement: 1, score: 88 },
    ];

    const resultat = valeurs(normaliserManche(DUEL, entrees, libre));

    expect(resultat.map((r) => [r.placement, r.score])).toStrictEqual([
      [2, 95],
      [1, 88],
    ]);
  });

  it.each([
    ["1, 1, 2 (le suivant d'un ex aequo est sauté)", [1, 1, 2, 3]],
    ["2, 2 (personne n'est premier)", [2, 2, 3, 4]],
    ["une place à zéro", [0, 1, 2, 3]],
    ["une place au-delà du nombre de participants", [1, 2, 3, 9]],
    ["une place décimale", [1, 2, 3, 4.5]],
  ])("refuse les places incohérentes : %s", (_cas, donnees) => {
    const resultat = normaliserManche(LOBBY, places(...donnees), libre);

    expect(resultat.ok).toBe(false);
    expect(!resultat.ok && resultat.erreur.code).toBe("PLACES_INCOHERENTES");
  });

  it("refuse 2-2 dans un duel : si deux sont deuxièmes, il manque un premier", () => {
    expect(normaliserManche(DUEL, places(2, 2), libre).ok).toBe(false);
  });

  it("accepte 1-2, 2-1 et 1-1 dans un duel", () => {
    for (const donnees of [
      [1, 2],
      [2, 1],
      [1, 1],
    ]) {
      expect(normaliserManche(DUEL, places(...donnees), libre).ok, donnees.join("-")).toBe(true);
    }
  });
});

describe("normaliserManche : qui est saisi", () => {
  it("refuse un participant qui manque", () => {
    const resultat = normaliserManche(LOBBY, places(1, 2, 3), libre);

    expect(!resultat.ok && resultat.erreur.code).toBe("PARTICIPANT_MANQUANT");
  });

  it("refuse un participant qui ne joue pas ce match", () => {
    const resultat = normaliserManche(
      DUEL,
      [
        { participantId: "a", placement: 1 },
        { participantId: "intrus", placement: 2 },
      ],
      libre,
    );

    expect(!resultat.ok && resultat.erreur.code).toBe("PARTICIPANT_INCONNU");
  });

  it("refuse un participant en double", () => {
    const resultat = normaliserManche(
      DUEL,
      [
        { participantId: "a", placement: 1 },
        { participantId: "a", placement: 2 },
      ],
      libre,
    );

    expect(!resultat.ok && resultat.erreur.code).toBe("PARTICIPANT_EN_DOUBLE");
  });

  it("refuse un mélange de places et de scores : on ne saurait pas comparer", () => {
    const resultat = normaliserManche(
      DUEL,
      [
        { participantId: "a", placement: 1 },
        { participantId: "b", score: 5 },
      ],
      libre,
    );

    expect(!resultat.ok && resultat.erreur.code).toBe("RESULTAT_INCOMPLET");
  });

  it("refuse un participant sans place ni score", () => {
    const resultat = normaliserManche(
      DUEL,
      [{ participantId: "a" }, { participantId: "b" }],
      libre,
    );

    expect(!resultat.ok && resultat.erreur.code).toBe("RESULTAT_INCOMPLET");
  });
});

describe("normaliserManche : l'élimination", () => {
  it("refuse une manche nulle, que les places ou les scores la disent", () => {
    for (const entrees of [places(1, 1), scores(7, 7)]) {
      const resultat = normaliserManche(DUEL, entrees, elimination);
      expect(!resultat.ok && resultat.erreur.code).toBe("MANCHE_NULLE_INTERDITE");
    }
  });

  it("accepte la nulle hors élimination : échecs, poules, ronde suisse", () => {
    expect(normaliserManche(DUEL, places(1, 1), libre).ok).toBe(true);
  });

  it("accepte un vainqueur en élimination", () => {
    expect(normaliserManche(DUEL, places(1, 2), elimination).ok).toBe(true);
  });
});

describe("evaluerMatch : un duel", () => {
  it("BO1 : une manche décide", () => {
    const evaluation = evaluerMatch(DUEL, 1, [duel(1, "a")]);

    expect(evaluation).toMatchObject({ termine: true, vainqueur: "a", nul: false });
    expect(evaluation.victoires).toStrictEqual({ a: 1, b: 0 });
  });

  it("BO3 : pas fini à 1-0, fini à 2-0", () => {
    expect(evaluerMatch(DUEL, 3, [duel(1, "a")])).toMatchObject({
      termine: false,
      vainqueur: null,
    });
    expect(evaluerMatch(DUEL, 3, [duel(1, "a"), duel(2, "a")])).toMatchObject({
      termine: true,
      vainqueur: "a",
    });
  });

  it("BO3 : fini à 2-1 après une manche décisive", () => {
    const evaluation = evaluerMatch(DUEL, 3, [duel(1, "a"), duel(2, "b"), duel(3, "b")]);

    expect(evaluation).toMatchObject({ termine: true, vainqueur: "b" });
    expect(evaluation.victoires).toStrictEqual({ a: 1, b: 2 });
  });

  it("BO5 : il faut 3 manches gagnées", () => {
    expect(evaluerMatch(DUEL, 5, [duel(1, "a"), duel(2, "a")]).termine).toBe(false);
    expect(evaluerMatch(DUEL, 5, [duel(1, "a"), duel(2, "a"), duel(3, "a")]).termine).toBe(true);
  });

  it("une manche nulle en BO1 termine le match sur un nul : une partie d'échecs nulle", () => {
    const evaluation = evaluerMatch(DUEL, 1, [duel(1, "nul")]);

    expect(evaluation).toMatchObject({ termine: true, vainqueur: null, nul: true });
    expect(evaluation.victoires).toStrictEqual({ a: 0, b: 0 });
  });

  it("une nulle ne compte pour personne", () => {
    const evaluation = evaluerMatch(DUEL, 3, [duel(1, "nul"), duel(2, "a")]);

    expect(evaluation.victoires).toStrictEqual({ a: 1, b: 0 });
    expect(evaluation.termine).toBe(false);
  });

  it("toutes les manches jouées sans majorité : le match est nul", () => {
    const evaluation = evaluerMatch(DUEL, 3, [duel(1, "a"), duel(2, "b"), duel(3, "nul")]);

    expect(evaluation).toMatchObject({ termine: true, vainqueur: null, nul: true });
  });

  it("n'est pas terminé sans aucune manche", () => {
    expect(evaluerMatch(DUEL, 3, [])).toMatchObject({ termine: false, manchesJouees: 0 });
  });
});

describe("evaluerMatch : un lobby", () => {
  const manche = (numero: number, ...p: number[]): MancheJouee => ({
    numero,
    places: { a: p[0] ?? 0, b: p[1] ?? 0, c: p[2] ?? 0, d: p[3] ?? 0 },
  });

  it("n'est terminé que lorsque toutes les manches sont jouées, sans majorité", () => {
    expect(evaluerMatch(LOBBY, 3, [manche(1, 1, 2, 3, 4), manche(2, 1, 2, 3, 4)]).termine).toBe(
      false,
    );
    expect(
      evaluerMatch(LOBBY, 3, [manche(1, 1, 2, 3, 4), manche(2, 1, 2, 3, 4), manche(3, 2, 1, 3, 4)])
        .termine,
    ).toBe(true);
  });

  it("compte les premières places de chacun, sans désigner de vainqueur du match", () => {
    const evaluation = evaluerMatch(LOBBY, 2, [manche(1, 1, 2, 3, 4), manche(2, 2, 1, 3, 4)]);

    expect(evaluation.victoires).toStrictEqual({ a: 1, b: 1, c: 0, d: 0 });
    expect(evaluation.vainqueur).toBeNull();
    expect(evaluation.nul).toBe(false);
  });
});

describe("premiereMancheEnTrop", () => {
  it("ne trouve rien quand les manches se suivent jusqu'à la fin du match", () => {
    expect(premiereMancheEnTrop(DUEL, 3, [duel(1, "a"), duel(2, "b"), duel(3, "a")])).toBeNull();
    expect(premiereMancheEnTrop(DUEL, 3, [duel(1, "a"), duel(2, "a")])).toBeNull();
  });

  it("trouve la manche jouée alors que le match était déjà décidé", () => {
    expect(premiereMancheEnTrop(DUEL, 3, [duel(1, "a"), duel(2, "a"), duel(3, "b")])).toBe(3);
  });

  it("trouve la manche en trop après une correction qui décide le match plus tôt", () => {
    // Avant : 1-0, 0-1, puis la manche 3. On corrige la manche 2 en victoire pour A : 2-0 fini.
    const apres = [duel(1, "a"), duel(2, "a"), duel(3, "b")];

    expect(premiereMancheEnTrop(DUEL, 3, apres)).toBe(3);
  });

  it("ne dépend pas de l'ordre dans lequel on lui donne les manches", () => {
    expect(premiereMancheEnTrop(DUEL, 3, [duel(3, "b"), duel(1, "a"), duel(2, "a")])).toBe(3);
  });
});
