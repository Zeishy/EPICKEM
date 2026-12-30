import { describe, expect, it, vi } from "vitest";
import type { SeededParticipant } from "@epickem/engine";
import { parseConfigEtape, type ConfigEtape } from "../../etape.config.js";
import { genererPlan, semer, type Resultat } from "../generer.js";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `i${i + 1}`);
const seedes = (n: number): SeededParticipant[] =>
  ids(n).map((participantId, i) => ({ participantId, seed: i + 1 }));

/** La configuration normalisée d'un format, comme elle est stockée. */
function config(format: ConfigEtape["format"], brute: unknown = {}): ConfigEtape {
  const lue = parseConfigEtape(format, brute);
  if (!lue.ok) throw new Error(JSON.stringify(lue.erreurs));
  return lue.valeur;
}

function reussi<T>(resultat: Resultat<T>): T {
  if (!resultat.ok) throw new Error(`${resultat.erreur.code} : ${resultat.erreur.message}`);
  return resultat.valeur;
}

const graineFixe = () => "graine-generee";

describe("semer : seeding aléatoire", () => {
  const aleatoire = config("SINGLE_ELIMINATION").config;

  it("attribue les seeds 1 à N à chacun, une seule fois", () => {
    const { participants } = reussi(semer(ids(8), aleatoire, {}, graineFixe));

    expect(participants.map((p) => p.seed).sort((a, b) => a - b)).toStrictEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(new Set(participants.map((p) => p.participantId))).toStrictEqual(new Set(ids(8)));
  });

  it("tire une graine quand la configuration n'en a pas, et la rend pour qu'on la garde", () => {
    const tirage = vi.fn(graineFixe);

    const resultat = reussi(semer(ids(8), aleatoire, {}, tirage));

    expect(tirage).toHaveBeenCalledOnce();
    expect(resultat.graine).toBe("graine-generee");
  });

  it("réutilise la graine de la configuration, sans en tirer une autre", () => {
    const tirage = vi.fn(graineFixe);
    const avecGraine = config("SINGLE_ELIMINATION", {
      seeding: { type: "RANDOM", graine: "finale-2027" },
    }).config;

    const resultat = reussi(semer(ids(8), avecGraine, {}, tirage));

    expect(tirage).not.toHaveBeenCalled();
    expect(resultat.graine).toBe("finale-2027");
  });

  it("est reproductible : la même graine donne le même seeding, quel que soit l'ordre d'arrivée", () => {
    const avecGraine = config("SINGLE_ELIMINATION", {
      seeding: { type: "RANDOM", graine: "g" },
    }).config;

    const un = reussi(semer(ids(12), avecGraine, {}, graineFixe)).participants;
    const deux = reussi(semer([...ids(12)].reverse(), avecGraine, {}, graineFixe)).participants;

    expect(un).toStrictEqual(deux);
  });

  it("refuse un ordre ou des valeurs : ils seraient ignorés", () => {
    for (const entrees of [{ ordre: ids(8) }, { valeurs: { i1: 1 } }]) {
      const resultat = semer(ids(8), aleatoire, entrees, graineFixe);
      expect(resultat.ok).toBe(false);
      expect(!resultat.ok && resultat.erreur.code).toBe("ENTREES_INUTILES");
    }
  });
});

describe("semer : seeding manuel", () => {
  const manuel = config("SINGLE_ELIMINATION", { seeding: { type: "MANUAL" } }).config;

  it("suit exactement l'ordre donné par l'admin", () => {
    const ordre = ["i3", "i1", "i4", "i2"];

    const { participants } = reussi(semer(ids(4), manuel, { ordre }, graineFixe));

    expect(participants).toStrictEqual([
      { participantId: "i3", seed: 1 },
      { participantId: "i1", seed: 2 },
      { participantId: "i4", seed: 3 },
      { participantId: "i2", seed: 4 },
    ]);
  });

  it("ne produit pas de graine : rien n'a été tiré", () => {
    expect(reussi(semer(ids(4), manuel, { ordre: ids(4) }, graineFixe)).graine).toBeUndefined();
  });

  it("exige l'ordre", () => {
    const resultat = semer(ids(4), manuel, {}, graineFixe);

    expect(!resultat.ok && resultat.erreur.code).toBe("ORDRE_REQUIS");
  });

  it("refuse des valeurs : elles serviraient à un seeding par classement", () => {
    const resultat = semer(ids(4), manuel, { ordre: ids(4), valeurs: { i1: 1 } }, graineFixe);

    expect(!resultat.ok && resultat.erreur.code).toBe("VALEURS_INUTILES");
  });

  it.each([
    ["un participant inconnu", ["i1", "i2", "i3", "zzz"], "UNKNOWN_PARTICIPANT"],
    ["un participant manquant", ["i1", "i2", "i3"], "MISSING_PARTICIPANT"],
    ["un participant en double", ["i1", "i2", "i3", "i3"], "DUPLICATE_PARTICIPANT"],
  ])("refuse l'ordre avec %s", (_cas, ordre, code) => {
    const resultat = semer(ids(4), manuel, { ordre }, graineFixe);

    expect(resultat.ok).toBe(false);
    expect(!resultat.ok && resultat.erreur.code).toBe(code);
  });
});

describe("semer : seeding par classement", () => {
  const classement = (direction: "ASC" | "DESC") =>
    config("SINGLE_ELIMINATION", { seeding: { type: "RANKING", direction } }).config;
  const valeurs = { i1: 1500, i2: 1900, i3: 1700, i4: 1100 };

  it("DESC : la plus grande valeur est seed 1, comme un Elo", () => {
    const { participants } = reussi(semer(ids(4), classement("DESC"), { valeurs }, graineFixe));

    expect(participants.map((p) => p.participantId)).toStrictEqual(["i2", "i3", "i1", "i4"]);
  });

  it("ASC : la plus petite valeur est seed 1, comme une place au classement", () => {
    const { participants } = reussi(semer(ids(4), classement("ASC"), { valeurs }, graineFixe));

    expect(participants.map((p) => p.participantId)).toStrictEqual(["i4", "i1", "i3", "i2"]);
  });

  it("place en dernier ceux dont on n'a pas la valeur, dans l'ordre d'inscription", () => {
    const { participants } = reussi(
      semer(ids(4), classement("DESC"), { valeurs: { i3: 100 } }, graineFixe),
    );

    expect(participants.map((p) => p.participantId)).toStrictEqual(["i3", "i1", "i2", "i4"]);
  });

  it("exige les valeurs, et refuse un ordre", () => {
    const sans = semer(ids(4), classement("DESC"), {}, graineFixe);
    expect(!sans.ok && sans.erreur.code).toBe("VALEURS_REQUISES");

    const avecOrdre = semer(ids(4), classement("DESC"), { ordre: ids(4), valeurs }, graineFixe);
    expect(!avecOrdre.ok && avecOrdre.erreur.code).toBe("ORDRE_INUTILE");
  });

  it("refuse une valeur pour quelqu'un qui n'est pas un participant confirmé", () => {
    const resultat = semer(ids(4), classement("DESC"), { valeurs: { zzz: 1 } }, graineFixe);

    expect(!resultat.ok && resultat.erreur.code).toBe("UNKNOWN_PARTICIPANT");
  });

  it("refuse une valeur qui n'est pas un nombre", () => {
    const resultat = semer(ids(4), classement("DESC"), { valeurs: { i1: Number.NaN } }, graineFixe);

    expect(!resultat.ok && resultat.erreur.code).toBe("INVALID_VALUE");
  });
});

describe("genererPlan", () => {
  it("élimination simple : 4 participants, 3 matchs", () => {
    const { plan } = reussi(genererPlan(config("SINGLE_ELIMINATION"), seedes(4)));

    expect(plan.matchs).toHaveLength(3);
  });

  it("élimination simple : la petite finale ajoute un match", () => {
    const { plan } = reussi(
      genererPlan(config("SINGLE_ELIMINATION", { petiteFinale: true }), seedes(4)),
    );

    expect(plan.matchs).toHaveLength(4);
  });

  it("double élimination : un loser bracket et une grande finale", () => {
    const { plan } = reussi(genererPlan(config("DOUBLE_ELIMINATION"), seedes(8)));

    expect(plan.matchs.some((m) => m.bracket === "LOSER")).toBe(true);
    expect(plan.matchs.filter((m) => m.bracket === "GRAND_FINAL")).toHaveLength(2);
  });

  it("double élimination : la grande finale est rangée au-dessus du winner bracket", () => {
    const { plan } = reussi(genererPlan(config("DOUBLE_ELIMINATION"), seedes(8)));

    const finale = plan.matchs.find((m) => m.cle === "GF");
    expect(finale?.tour).toBe(4);
  });

  it("poules : le nombre de poules et l'aller-retour de la configuration", () => {
    const simple = reussi(genererPlan(config("GROUP_STAGE", { poules: 2 }), seedes(8)));
    const retour = reussi(
      genererPlan(config("GROUP_STAGE", { poules: 2, matchsRetour: 2 }), seedes(8)),
    );

    expect(simple.plan.matchs).toHaveLength(12);
    expect(retour.plan.matchs).toHaveLength(24);
    expect(new Set(simple.plan.matchs.map((m) => m.groupe))).toStrictEqual(new Set([1, 2]));
  });

  it("ronde suisse : fixe le nombre de rondes par défaut dans la configuration", () => {
    const { plan, complements } = reussi(genererPlan(config("SWISS"), seedes(8)));

    expect(complements).toStrictEqual({ rondes: 3 });
    expect(plan.matchs).toHaveLength(4);
  });

  it("ronde suisse : respecte le nombre de rondes que l'admin a demandé", () => {
    const { complements } = reussi(genererPlan(config("SWISS", { rondes: 5 }), seedes(8)));

    expect(complements).toStrictEqual({ rondes: 5 });
  });

  it("ronde suisse : l'exempt d'un nombre impair devient un match d'un seul participant", () => {
    const { plan } = reussi(genererPlan(config("SWISS"), seedes(7)));

    expect(plan.matchs.filter((m) => m.slots.length === 1)).toHaveLength(1);
  });

  it("FFA : des lobbies, avec le nombre de manches de la configuration", () => {
    const { plan } = reussi(
      genererPlan(
        config("FFA", { tailleLobby: 8, manches: 3, pointsPlacement: [10, 6, 3] }),
        seedes(16),
      ),
    );

    expect(plan.matchs).toHaveLength(2);
    expect(plan.matchs.every((m) => m.bestOf === 3)).toBe(true);
  });

  it("rend tel quel un refus du moteur : trop de poules pour les participants", () => {
    const resultat = genererPlan(config("GROUP_STAGE", { poules: 5 }), seedes(4));

    expect(resultat.ok).toBe(false);
    expect(!resultat.ok && resultat.erreur.code).toBe("NOT_ENOUGH_PARTICIPANTS");
  });

  it("transmet le barème et le départage de la configuration à la ronde suisse", () => {
    // Sans erreur de départage ou de barème : la configuration est acceptée par le moteur.
    const resultat = genererPlan(
      config("SWISS", {
        bareme: { victoire: 2, nul: 1, defaite: 0 },
        departage: ["BUCHHOLZ", "SEED"],
        pointsExempt: 1,
      }),
      seedes(8),
    );

    expect(resultat.ok).toBe(true);
  });
});
