import { describe, expect, it } from "vitest";
import {
  ChampInscriptionSchema,
  ChampsInscriptionSchema,
  validerReponses,
  type ChampInscription,
} from "../champs.js";

const champ = (surcharge: Partial<ChampInscription> & Pick<ChampInscription, "cle" | "type">) =>
  ChampInscriptionSchema.parse({ libelle: surcharge.cle, ...surcharge });

describe("ChampInscriptionSchema", () => {
  it("accepte les trois types, obligatoire à faux par défaut", () => {
    expect(champ({ cle: "pseudo_en_jeu", type: "TEXTE" }).obligatoire).toBe(false);
    expect(champ({ cle: "rang", type: "NOMBRE", obligatoire: true }).obligatoire).toBe(true);
    expect(
      champ({ cle: "plateforme", type: "LISTE", options: ["PC", "PlayStation"] }).options,
    ).toStrictEqual(["PC", "PlayStation"]);
  });

  it("exige des choix pour une LISTE, et les refuse ailleurs", () => {
    const base = { libelle: "x" };
    expect(ChampInscriptionSchema.safeParse({ ...base, cle: "a", type: "LISTE" }).success).toBe(
      false,
    );
    expect(
      ChampInscriptionSchema.safeParse({ ...base, cle: "a", type: "TEXTE", options: ["x", "y"] })
        .success,
    ).toBe(false);
  });

  it.each([
    ["un seul choix", ["PC"]],
    ["des doublons", ["PC", "PC"]],
    ["un choix vide", ["PC", " "]],
  ])("refuse une liste avec %s", (_nom, options) => {
    expect(
      ChampInscriptionSchema.safeParse({ cle: "a", libelle: "x", type: "LISTE", options }).success,
    ).toBe(false);
  });

  it.each(["Rang", "1rang", "rang total", ""])("refuse la clé %j", (cle) => {
    expect(ChampInscriptionSchema.safeParse({ cle, libelle: "x", type: "TEXTE" }).success).toBe(
      false,
    );
  });

  it("refuse un réglage inconnu plutôt que de l'ignorer", () => {
    expect(
      ChampInscriptionSchema.safeParse({ cle: "a", libelle: "x", type: "TEXTE", requis: true })
        .success,
    ).toBe(false);
  });
});

describe("ChampsInscriptionSchema", () => {
  it("refuse deux champs de même clé", () => {
    const deux = [
      { cle: "rang", libelle: "Rang", type: "NOMBRE" },
      { cle: "rang", libelle: "Autre", type: "TEXTE" },
    ];
    expect(ChampsInscriptionSchema.safeParse(deux).success).toBe(false);
  });

  it("refuse plus de 20 champs", () => {
    const trop = Array.from({ length: 21 }, (_, i) => ({
      cle: `champ_${i}`,
      libelle: "x",
      type: "TEXTE",
    }));
    expect(ChampsInscriptionSchema.safeParse(trop).success).toBe(false);
  });

  it("accepte une liste vide : le tournoi ne demande rien", () => {
    expect(ChampsInscriptionSchema.safeParse([]).success).toBe(true);
  });
});

describe("validerReponses", () => {
  const champs = [
    champ({ cle: "pseudo_en_jeu", type: "TEXTE", obligatoire: true }),
    champ({ cle: "rang", type: "NOMBRE" }),
    champ({ cle: "plateforme", type: "LISTE", options: ["PC", "PlayStation", "Xbox"] }),
  ];
  const strict = { exigerObligatoires: true };

  it("accepte des réponses valides et ne garde que ce qui est répondu", () => {
    const resultat = validerReponses(champs, { pseudo_en_jeu: "  Faker  ", rang: 12 }, strict);

    expect(resultat).toStrictEqual({ ok: true, valeur: { pseudo_en_jeu: "Faker", rang: 12 } });
  });

  it("accepte l'absence de réponses quand rien n'est obligatoire", () => {
    expect(validerReponses([champs[1]!], undefined, strict)).toStrictEqual({
      ok: true,
      valeur: {},
    });
  });

  it("refuse un champ obligatoire absent, vide ou fait d'espaces", () => {
    for (const reponses of [{}, { pseudo_en_jeu: "" }, { pseudo_en_jeu: "   " }]) {
      const resultat = validerReponses(champs, reponses, strict);
      expect(resultat.ok).toBe(false);
      expect(!resultat.ok && resultat.erreurs[0]).toMatchObject({
        field: "champs.pseudo_en_jeu",
        code: "required",
      });
    }
  });

  it("n'exige pas les champs obligatoires quand c'est l'admin qui inscrit", () => {
    expect(validerReponses(champs, {}, { exigerObligatoires: false }).ok).toBe(true);
  });

  it("vérifie quand même le type de ce que l'admin renseigne", () => {
    expect(validerReponses(champs, { rang: "premier" }, { exigerObligatoires: false }).ok).toBe(
      false,
    );
  });

  it("refuse une clé que le tournoi ne demande pas", () => {
    const resultat = validerReponses(champs, { pseudo_en_jeu: "x", age: 30 }, strict);

    expect(resultat.ok).toBe(false);
    expect(!resultat.ok && resultat.erreurs).toStrictEqual([
      expect.objectContaining({ field: "champs.age", code: "unrecognized_keys" }),
    ]);
  });

  it.each([
    ["un nombre pour un texte", { pseudo_en_jeu: 42 }],
    ["un texte pour un nombre", { pseudo_en_jeu: "x", rang: "12" }],
    ["un nombre infini", { pseudo_en_jeu: "x", rang: Infinity }],
    ["un choix hors liste", { pseudo_en_jeu: "x", plateforme: "Switch" }],
    ["un texte trop long", { pseudo_en_jeu: "x".repeat(501) }],
  ])("refuse %s", (_cas, reponses) => {
    expect(validerReponses(champs, reponses, strict).ok).toBe(false);
  });

  it("cumule les erreurs au lieu de s'arrêter à la première", () => {
    const resultat = validerReponses(champs, { rang: "x", plateforme: "Switch" }, strict);

    expect(!resultat.ok && resultat.erreurs.map((e) => e.field).sort()).toStrictEqual([
      "champs.plateforme",
      "champs.pseudo_en_jeu",
      "champs.rang",
    ]);
  });

  it("dit les choix permis dans le message d'une liste", () => {
    const resultat = validerReponses(champs, { pseudo_en_jeu: "x", plateforme: "Switch" }, strict);

    expect(!resultat.ok && resultat.erreurs[0]?.message).toContain("PC, PlayStation, Xbox");
  });
});
