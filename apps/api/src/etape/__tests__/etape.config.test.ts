import { describe, expect, it } from "vitest";
import { parseConfigEtape } from "../etape.config.js";
import { CreateEtapeInputSchema, UpdateEtapeInputSchema } from "../etape.schemas.js";

const lire = (format: Parameters<typeof parseConfigEtape>[0], brute: unknown) => {
  const resultat = parseConfigEtape(format, brute);
  if (!resultat.ok) throw new Error(JSON.stringify(resultat.erreurs));
  return resultat.valeur.config;
};

describe("configuration par format : valeurs par défaut", () => {
  it("élimination simple : BO1, seeding aléatoire, pas de petite finale", () => {
    expect(lire("SINGLE_ELIMINATION", {})).toStrictEqual({
      petiteFinale: false,
      bestOf: { defaut: 1 },
      seeding: { type: "RANDOM" },
    });
  });

  it("double élimination : grande finale avec reset par défaut", () => {
    expect(lire("DOUBLE_ELIMINATION", {})).toMatchObject({ reinitialisationGrandeFinale: true });
  });

  it("poules : barème 3/1/0, un seul tour, départage confrontation directe puis manches puis seed", () => {
    expect(lire("GROUP_STAGE", { poules: 4 })).toStrictEqual({
      poules: 4,
      matchsRetour: 1,
      bareme: { victoire: 3, nul: 1, defaite: 0 },
      departage: ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "SEED"],
      bestOf: { defaut: 1 },
      seeding: { type: "RANDOM" },
    });
  });

  it("ronde suisse : départage Buchholz par défaut, rondes laissées au lancement", () => {
    const config = lire("SWISS", {});
    expect(config).toMatchObject({ departage: ["BUCHHOLZ", "GAME_DIFFERENCE", "SEED"] });
    expect(config).not.toHaveProperty("rondes");
  });

  it("FFA : une manche par lobby, départage par défaut du moteur", () => {
    expect(lire("FFA", { tailleLobby: 8, pointsPlacement: [10, 6, 3] })).toStrictEqual({
      tailleLobby: 8,
      manches: 1,
      pointsPlacement: [10, 6, 3],
      departage: ["WINS", "COUNTBACK", "LAST_GAME"],
      seeding: { type: "RANDOM" },
    });
  });

  it("accepte une configuration absente quand aucun réglage n'est obligatoire", () => {
    expect(parseConfigEtape("SINGLE_ELIMINATION", undefined).ok).toBe(true);
  });
});

describe("configuration par format : réglages obligatoires et refusés", () => {
  it("exige le nombre de poules", () => {
    const resultat = parseConfigEtape("GROUP_STAGE", {});
    expect(resultat.ok).toBe(false);
    expect(!resultat.ok && resultat.erreurs[0]?.field).toBe("config.poules");
  });

  it("exige la taille de lobby et les points de placement en FFA", () => {
    expect(parseConfigEtape("FFA", {}).ok).toBe(false);
    expect(parseConfigEtape("FFA", { tailleLobby: 8 }).ok).toBe(false);
  });

  it("refuse un BO sur un FFA : un lobby joue des manches, pas un match en BO", () => {
    const resultat = parseConfigEtape("FFA", {
      tailleLobby: 8,
      pointsPlacement: [1],
      bestOf: { defaut: 3 },
    });
    expect(resultat.ok).toBe(false);
  });

  it("refuse un barème sur une élimination simple, plutôt que de l'ignorer", () => {
    const resultat = parseConfigEtape("SINGLE_ELIMINATION", {
      bareme: { victoire: 3, nul: 1, defaite: 0 },
    });
    expect(resultat.ok).toBe(false);
  });

  it("refuse une faute de frappe dans un nom de réglage", () => {
    expect(parseConfigEtape("SINGLE_ELIMINATION", { petiteFinal: true }).ok).toBe(false);
  });
});

describe("BO par tour", () => {
  it("accepte BO1, BO3, BO5 par défaut et par tour", () => {
    const config = lire("SINGLE_ELIMINATION", { bestOf: { defaut: 3, parTour: { "4": 5 } } });
    expect(config).toMatchObject({ bestOf: { defaut: 3, parTour: { "4": 5 } } });
  });

  it.each([2, 4, 7, 0])("refuse un BO%i", (bo) => {
    expect(parseConfigEtape("SINGLE_ELIMINATION", { bestOf: { defaut: bo } }).ok).toBe(false);
  });

  it.each(["0", "abc", "-1", "100"])("refuse le tour %j", (tour) => {
    const resultat = parseConfigEtape("SINGLE_ELIMINATION", {
      bestOf: { defaut: 1, parTour: { [tour]: 3 } },
    });
    expect(resultat.ok).toBe(false);
  });
});

describe("seeding", () => {
  it("accepte le seeding manuel, aléatoire avec graine, et par classement", () => {
    expect(parseConfigEtape("SWISS", { seeding: { type: "MANUAL" } }).ok).toBe(true);
    expect(
      parseConfigEtape("SWISS", { seeding: { type: "RANDOM", graine: "finale-2027" } }).ok,
    ).toBe(true);
    expect(parseConfigEtape("SWISS", { seeding: { type: "RANKING", direction: "DESC" } }).ok).toBe(
      true,
    );
  });

  it("exige la direction d'un seeding par classement", () => {
    expect(parseConfigEtape("SWISS", { seeding: { type: "RANKING" } }).ok).toBe(false);
  });

  it("refuse une méthode inconnue, et une graine sur un seeding manuel", () => {
    expect(parseConfigEtape("SWISS", { seeding: { type: "ELO" } }).ok).toBe(false);
    expect(parseConfigEtape("SWISS", { seeding: { type: "MANUAL", graine: "x" } }).ok).toBe(false);
  });
});

describe("barème et départage", () => {
  it("refuse un barème où la victoire ne rapporte pas plus que la défaite", () => {
    const resultat = parseConfigEtape("GROUP_STAGE", {
      poules: 2,
      bareme: { victoire: 0, nul: 0, defaite: 0 },
    });
    expect(resultat.ok).toBe(false);
  });

  it("refuse un critère de départage répété ou inconnu", () => {
    expect(parseConfigEtape("GROUP_STAGE", { poules: 2, departage: ["SEED", "SEED"] }).ok).toBe(
      false,
    );
    expect(parseConfigEtape("GROUP_STAGE", { poules: 2, departage: ["ALEATOIRE"] }).ok).toBe(false);
  });

  it("accepte un départage vide : l'étape s'en tient aux points", () => {
    expect(parseConfigEtape("GROUP_STAGE", { poules: 2, departage: [] }).ok).toBe(true);
  });

  it("refuse en FFA un critère du moteur de poules, et inversement", () => {
    expect(
      parseConfigEtape("FFA", { tailleLobby: 4, pointsPlacement: [1], departage: ["BUCHHOLZ"] }).ok,
    ).toBe(false);
    expect(parseConfigEtape("GROUP_STAGE", { poules: 2, departage: ["WINS"] }).ok).toBe(false);
  });
});

describe("qualification", () => {
  it("complète le seeding et l'égalité par défaut", () => {
    const config = lire("GROUP_STAGE", { poules: 4, qualification: { parGroupe: 2 } });
    expect(config).toMatchObject({
      qualification: { parGroupe: 2, seeding: "BY_RANK", egalite: "ERREUR" },
    });
  });

  it("refuse zéro qualifié", () => {
    expect(parseConfigEtape("SWISS", { qualification: { parGroupe: 0 } }).ok).toBe(false);
  });
});

describe("CreateEtapeInputSchema", () => {
  const base = { nom: "Phase de poules", type: "GROUP_STAGE" as const };

  it("valide `config` contre le format de l'étape", () => {
    expect(
      CreateEtapeInputSchema.safeParse({ ...base, format: "GROUP_STAGE", config: { poules: 4 } })
        .success,
    ).toBe(true);
    // Les mêmes réglages ne valent pas pour un autre format.
    expect(
      CreateEtapeInputSchema.safeParse({ ...base, format: "SWISS", config: { poules: 4 } }).success,
    ).toBe(false);
  });

  it("complète config pour un format sans réglage obligatoire", () => {
    const resultat = CreateEtapeInputSchema.parse({
      nom: "Finale",
      type: "PLAYOFF",
      format: "SINGLE_ELIMINATION",
    });
    expect(resultat.config).toMatchObject({ petiteFinale: false, bestOf: { defaut: 1 } });
  });

  it("refuse un format inconnu et une date de fin avant le début", () => {
    expect(CreateEtapeInputSchema.safeParse({ ...base, format: "LIGUE" }).success).toBe(false);
    expect(
      CreateEtapeInputSchema.safeParse({
        nom: "x",
        type: "PLAYOFF",
        format: "SINGLE_ELIMINATION",
        commenceAt: "2027-01-02T10:00:00Z",
        termineAt: "2027-01-01T10:00:00Z",
      }).success,
    ).toBe(false);
  });

  it("refuse un nom vide et un ordre inférieur à 1", () => {
    const valide = { type: "PLAYOFF", format: "SINGLE_ELIMINATION" };
    expect(CreateEtapeInputSchema.safeParse({ ...valide, nom: "  " }).success).toBe(false);
    expect(CreateEtapeInputSchema.safeParse({ ...valide, nom: "x", ordre: 0 }).success).toBe(false);
  });
});

describe("UpdateEtapeInputSchema", () => {
  it("accepte un patch partiel", () => {
    expect(UpdateEtapeInputSchema.safeParse({ nom: "Nouveau nom" }).success).toBe(true);
  });

  it("exige la configuration quand le format change", () => {
    expect(UpdateEtapeInputSchema.safeParse({ format: "SWISS" }).success).toBe(false);
    expect(UpdateEtapeInputSchema.safeParse({ format: "SWISS", config: {} }).success).toBe(true);
  });

  it("refuse de déplacer l'étape par ce biais : l'ordre a sa propre route", () => {
    expect(UpdateEtapeInputSchema.safeParse({ ordre: 1 }).success).toBe(false);
  });
});
