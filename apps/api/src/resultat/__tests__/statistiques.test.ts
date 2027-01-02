import { describe, expect, it } from "vitest";
import {
  validerStatistiques,
  type ContexteStatistiques,
  type DefinitionStatistique,
} from "../statistiques.js";

const definitions: DefinitionStatistique[] = [
  {
    id: "d-perso",
    cle: "personnage",
    libelle: "Personnage",
    type: "LISTE",
    options: ["Aegis", "Brume"],
  },
  {
    id: "d-carte",
    cle: "carte",
    libelle: "Carte",
    type: "LISTE",
    options: ["Citadelle", "Marais"],
  },
  { id: "d-kills", cle: "eliminations", libelle: "Éliminations", type: "ENTIER", options: null },
  { id: "d-sang", cle: "premier_sang", libelle: "Premier sang", type: "BOOLEEN", options: null },
  { id: "d-mvp", cle: "mvp", libelle: "MVP", type: "JOUEUR", options: null },
];

const contexte: ContexteStatistiques = {
  participants: ["p1", "p2"],
  joueurs: new Set(["joueur-1", "joueur-2"]),
};

const valider = (entrees: Parameters<typeof validerStatistiques>[1]) =>
  validerStatistiques(definitions, entrees, contexte);

describe("validerStatistiques", () => {
  it("accepte une statistique par type, et rend ce qu'il faut écrire", () => {
    const resultat = valider([
      { cle: "carte", valeur: "Marais" },
      { cle: "personnage", valeur: "Aegis", participantId: "p1" },
      { cle: "eliminations", valeur: 7, participantId: "p1" },
      { cle: "premier_sang", valeur: true, participantId: "p2" },
      { cle: "mvp", valeur: "joueur-2" },
    ]);

    expect(resultat).toStrictEqual({
      ok: true,
      valeur: [
        { definitionId: "d-carte", participantId: null, valeur: "Marais" },
        { definitionId: "d-perso", participantId: "p1", valeur: "Aegis" },
        { definitionId: "d-kills", participantId: "p1", valeur: 7 },
        { definitionId: "d-sang", participantId: "p2", valeur: true },
        { definitionId: "d-mvp", participantId: null, valeur: "joueur-2" },
      ],
    });
  });

  it("accepte une saisie sans statistique : elles sont facultatives", () => {
    expect(valider([])).toStrictEqual({ ok: true, valeur: [] });
  });

  it("refuse une statistique que le jeu ne relève pas", () => {
    const resultat = valider([{ cle: "soigneurs", valeur: 3 }]);

    expect(!resultat.ok && resultat.erreur).toMatchObject({
      code: "STATISTIQUE_INCONNUE",
      field: "statistiques.0",
    });
  });

  it.each([
    ["un choix qui n'est pas dans la liste", { cle: "carte", valeur: "Canyon" }],
    ["un nombre pour une liste", { cle: "carte", valeur: 3 }],
    ["un texte pour un entier", { cle: "eliminations", valeur: "7" }],
    ["un entier décimal", { cle: "eliminations", valeur: 3.5 }],
    ["un entier négatif", { cle: "eliminations", valeur: -1 }],
    ["un texte pour un booléen", { cle: "premier_sang", valeur: "oui" }],
    ["un joueur qui ne joue pas ce match", { cle: "mvp", valeur: "joueur-9" }],
    ["un nombre pour un joueur", { cle: "mvp", valeur: 1 }],
  ])("refuse %s", (_cas, entree) => {
    const resultat = valider([entree]);

    expect(!resultat.ok && resultat.erreur.code).toBe("VALEUR_INVALIDE");
    expect(!resultat.ok && resultat.erreur.field).toBe("statistiques.0.valeur");
  });

  it("accepte zéro pour un entier", () => {
    expect(valider([{ cle: "eliminations", valeur: 0, participantId: "p1" }]).ok).toBe(true);
  });

  it("dit les choix permis dans le message d'une liste", () => {
    const resultat = valider([{ cle: "carte", valeur: "Canyon" }]);

    expect(!resultat.ok && resultat.erreur.message).toContain("Citadelle, Marais");
  });

  it("refuse un participant qui ne joue pas ce match", () => {
    const resultat = valider([{ cle: "eliminations", valeur: 3, participantId: "intrus" }]);

    expect(!resultat.ok && resultat.erreur.code).toBe("PARTICIPANT_INCONNU");
  });

  it("refuse la même statistique deux fois pour le même participant", () => {
    const resultat = valider([
      { cle: "eliminations", valeur: 3, participantId: "p1" },
      { cle: "eliminations", valeur: 5, participantId: "p1" },
    ]);

    expect(!resultat.ok && resultat.erreur.code).toBe("STATISTIQUE_EN_DOUBLE");
  });

  it("accepte la même statistique pour deux participants différents", () => {
    const resultat = valider([
      { cle: "eliminations", valeur: 3, participantId: "p1" },
      { cle: "eliminations", valeur: 5, participantId: "p2" },
    ]);

    expect(resultat.ok).toBe(true);
  });

  it("distingue une statistique de la manche d'une statistique d'un participant", () => {
    const resultat = valider([
      { cle: "eliminations", valeur: 3 },
      { cle: "eliminations", valeur: 5, participantId: "p1" },
    ]);

    expect(resultat.ok).toBe(true);
  });

  it("nomme la statistique fautive par son rang dans la saisie", () => {
    const resultat = valider([
      { cle: "carte", valeur: "Marais" },
      { cle: "eliminations", valeur: "beaucoup", participantId: "p1" },
    ]);

    expect(!resultat.ok && resultat.erreur.field).toBe("statistiques.1.valeur");
  });
});
