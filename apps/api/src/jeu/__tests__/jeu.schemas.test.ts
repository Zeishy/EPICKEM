import { describe, expect, it } from "vitest";
import {
  CreateJeuInputSchema,
  CreateStatistiqueInputSchema,
  JeuListQuerySchema,
  UpdateJeuInputSchema,
  UpdateStatistiqueInputSchema,
} from "../jeu.schemas.js";

describe("CreateJeuInputSchema", () => {
  it("accepte un jeu minimal et un éditeur absent ou nul", () => {
    expect(CreateJeuInputSchema.safeParse({ slug: "echecs", nom: "Échecs" }).success).toBe(true);
    expect(
      CreateJeuInputSchema.safeParse({ slug: "echecs", nom: "Échecs", editeur: null }).success,
    ).toBe(true);
  });

  it.each(["Echecs", "arène", "double--tiret", "-debut", "fin-", "avec espace", ""])(
    "refuse le slug %j",
    (slug) => {
      expect(CreateJeuInputSchema.safeParse({ slug, nom: "x" }).success).toBe(false);
    },
  );

  it("refuse un nom vide ou fait d'espaces, et rogne les espaces autour", () => {
    expect(CreateJeuInputSchema.safeParse({ slug: "a", nom: "   " }).success).toBe(false);
    const parsed = CreateJeuInputSchema.parse({ slug: "a", nom: "  Arène  " });
    expect(parsed.nom).toBe("Arène");
  });
});

describe("UpdateJeuInputSchema", () => {
  it("accepte un patch partiel et permet d'effacer l'éditeur", () => {
    expect(UpdateJeuInputSchema.safeParse({}).success).toBe(true);
    expect(UpdateJeuInputSchema.safeParse({ nom: "Nouveau nom" }).success).toBe(true);
    expect(UpdateJeuInputSchema.safeParse({ editeur: null }).success).toBe(true);
  });

  it("valide les champs fournis", () => {
    expect(UpdateJeuInputSchema.safeParse({ slug: "Mauvais Slug" }).success).toBe(false);
  });
});

describe("JeuListQuerySchema", () => {
  it("applique 20 par défaut et plafonne à 100", () => {
    expect(JeuListQuerySchema.parse({}).take).toBe(20);
    expect(JeuListQuerySchema.parse({ take: "50", skip: "10" })).toStrictEqual({
      take: 50,
      skip: 10,
    });
    expect(JeuListQuerySchema.safeParse({ take: "101" }).success).toBe(false);
    expect(JeuListQuerySchema.safeParse({ skip: "-1" }).success).toBe(false);
  });
});

describe("CreateStatistiqueInputSchema", () => {
  const base = { cle: "eliminations", libelle: "Éliminations" };

  it("accepte les trois types sans choix", () => {
    for (const type of ["ENTIER", "BOOLEEN", "JOUEUR"] as const) {
      expect(CreateStatistiqueInputSchema.safeParse({ ...base, type }).success).toBe(true);
    }
  });

  it("accepte une LISTE avec au moins deux choix distincts", () => {
    const result = CreateStatistiqueInputSchema.safeParse({
      ...base,
      type: "LISTE",
      options: ["Citadelle", "Marais"],
    });
    expect(result.success).toBe(true);
  });

  it("exige des choix pour une LISTE", () => {
    const result = CreateStatistiqueInputSchema.safeParse({ ...base, type: "LISTE" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toStrictEqual(["options"]);
  });

  it.each([
    ["un seul choix", ["seul"]],
    ["des doublons", ["a", "a"]],
    ["un choix vide", ["a", "  "]],
  ])("refuse une LISTE avec %s", (_nom, options) => {
    expect(
      CreateStatistiqueInputSchema.safeParse({ ...base, type: "LISTE", options }).success,
    ).toBe(false);
  });

  it("refuse des choix sur un type qui n'en a pas", () => {
    for (const type of ["ENTIER", "BOOLEEN", "JOUEUR"] as const) {
      const result = CreateStatistiqueInputSchema.safeParse({ ...base, type, options: ["a", "b"] });
      expect(result.success).toBe(false);
    }
  });

  it("tolère options: null sur un type sans choix", () => {
    expect(
      CreateStatistiqueInputSchema.safeParse({ ...base, type: "ENTIER", options: null }).success,
    ).toBe(true);
  });

  it("refuse un type inconnu", () => {
    expect(CreateStatistiqueInputSchema.safeParse({ ...base, type: "DECIMAL" }).success).toBe(
      false,
    );
  });

  it.each(["Kills", "1kills", "kills total", "k-ills", ""])("refuse la clé %j", (cle) => {
    expect(
      CreateStatistiqueInputSchema.safeParse({ cle, libelle: "x", type: "ENTIER" }).success,
    ).toBe(false);
  });
});

describe("UpdateStatistiqueInputSchema", () => {
  it("accepte le libellé et les choix", () => {
    expect(UpdateStatistiqueInputSchema.safeParse({ libelle: "Nouveau" }).success).toBe(true);
    expect(UpdateStatistiqueInputSchema.safeParse({ options: ["a", "b"] }).success).toBe(true);
  });

  it("refuse de modifier le type ou la clé, au lieu de les ignorer en silence", () => {
    expect(UpdateStatistiqueInputSchema.safeParse({ type: "ENTIER" }).success).toBe(false);
    expect(UpdateStatistiqueInputSchema.safeParse({ cle: "autre" }).success).toBe(false);
  });
});
