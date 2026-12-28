import { describe, expect, it } from "vitest";
import type { SeededParticipant } from "@epickem/engine";
import { parseConfigEtape, type ConfigEtape } from "../../etape/etape.config.js";
import { genererStructure } from "../../etape/lancement/generer.js";
import {
  calculerEtatArbre,
  estArbre,
  type EtatArbre,
  type MatchTermine,
  type StructureArbre,
} from "../etat-arbre.js";

const seedes = (n: number): SeededParticipant[] =>
  Array.from({ length: n }, (_, i) => ({ participantId: `i${i + 1}`, seed: i + 1 }));

function config(format: ConfigEtape["format"], brute: unknown = {}): ConfigEtape {
  const lue = parseConfigEtape(format, brute);
  if (!lue.ok) throw new Error(JSON.stringify(lue.erreurs));
  return lue.valeur;
}

function arbre(
  format: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION",
  n: number,
  brute = {},
): StructureArbre {
  const structure = genererStructure(config(format, brute), seedes(n));
  if (!structure.ok || !estArbre(structure.valeur)) {
    throw new Error(structure.ok ? "pas un arbre" : structure.erreur.message);
  }
  return structure.valeur;
}

function etatDe(structure: StructureArbre, termines: readonly MatchTermine[]): EtatArbre {
  const etat = calculerEtatArbre(structure, termines);
  if (!etat.ok) throw new Error(`${etat.erreur.code} : ${etat.erreur.message}`);
  return etat.valeur;
}

/** Le numéro de seed d'une inscription `iN`. */
const seedDe = (id: string) => Number(id.slice(1));

/**
 * Joue le tournoi match après match : à chaque tour de boucle, le premier match prêt est joué,
 * et le mieux classé (le plus petit seed) le gagne. Rend les matchs joués, dans l'ordre, et l'état final.
 */
function jouer(structure: StructureArbre, favori = true) {
  const termines: MatchTermine[] = [];
  const joues: number[] = [];
  for (let garde = 0; garde < 500; garde++) {
    const etat = etatDe(structure, termines);
    const pret = [...etat.matchs]
      .filter(([, match]) => match.statut === "READY")
      .map(([ordre, match]) => ({ ordre, participants: match.participants }))
      .find(({ ordre }) => !termines.some((t) => t.ordre === ordre));
    if (!pret) return { termines, joues, etat };

    const [a, b] = pret.participants;
    if (a === null || b === null) throw new Error("un match prêt a un participant inconnu");
    const gagnant = seedDe(a) < seedDe(b) === favori ? a : b;
    const perdant = gagnant === a ? b : a;
    termines.push({ ordre: pret.ordre, victoires: { [gagnant]: 1, [perdant]: 0 } });
    joues.push(pret.ordre);
  }
  throw new Error("le tournoi ne se termine pas");
}

describe("calculerEtatArbre : avant tout résultat", () => {
  it("donne les participants des matchs du premier tour, et rien aux suivants", () => {
    const etat = etatDe(arbre("SINGLE_ELIMINATION", 8), []);

    const premier = etat.matchs.get(1);
    expect(premier?.statut).toBe("READY");
    expect(premier?.participants.every((p) => p !== null)).toBe(true);
    const finale = [...etat.matchs.values()].find((m) => m.participants.every((p) => p === null));
    expect(finale?.statut).toBe("WAITING");
    expect(etat.termine).toBe(false);
  });
});

describe("calculerEtatArbre : l'avance", () => {
  it("place le vainqueur d'un match dans le match suivant", () => {
    const structure = arbre("SINGLE_ELIMINATION", 4);
    // 4 participants : R1-M1 (seeds 1 et 4), R1-M2 (seeds 2 et 3), puis la finale.
    const avant = etatDe(structure, []);
    const finaleAvant = avant.matchs.get(3);
    expect(finaleAvant?.participants).toStrictEqual([null, null]);

    const apres = etatDe(structure, [{ ordre: 1, victoires: { i1: 1, i4: 0 } }]);

    const finale = apres.matchs.get(3);
    expect(finale?.participants.filter((p) => p !== null)).toStrictEqual(["i1"]);
    expect(finale?.statut).toBe("WAITING");
  });

  it("le match suivant est prêt dès que ses deux participants sont connus", () => {
    const structure = arbre("SINGLE_ELIMINATION", 4);

    const etat = etatDe(structure, [
      { ordre: 1, victoires: { i1: 1, i4: 0 } },
      { ordre: 2, victoires: { i2: 0, i3: 1 } },
    ]);

    expect(etat.matchs.get(3)).toMatchObject({ statut: "READY" });
    expect([...(etat.matchs.get(3)?.participants ?? [])].sort()).toStrictEqual(["i1", "i3"]);
  });

  it("une surprise : le moins bien classé qui gagne avance à la place du favori", () => {
    const structure = arbre("SINGLE_ELIMINATION", 4);

    const etat = etatDe(structure, [{ ordre: 1, victoires: { i1: 0, i4: 1 } }]);

    expect(etat.matchs.get(3)?.participants).toContain("i4");
    expect(etat.matchs.get(3)?.participants).not.toContain("i1");
  });

  it("envoie le perdant d'une demi-finale dans la petite finale", () => {
    const structure = arbre("SINGLE_ELIMINATION", 4, { petiteFinale: true });
    const etat = etatDe(structure, [
      { ordre: 1, victoires: { i1: 1, i4: 0 } },
      { ordre: 2, victoires: { i2: 1, i3: 0 } },
    ]);

    // La petite finale est jouée avant la finale : ordre 3.
    const petite = etat.matchs.get(3);
    expect([...(petite?.participants ?? [])].sort()).toStrictEqual(["i3", "i4"]);
  });

  it("désigne un exempt comme tel, sans qu'on lui saisisse de résultat", () => {
    const etat = etatDe(arbre("SINGLE_ELIMINATION", 5), []);

    expect([...etat.matchs.values()].filter((m) => m.statut === "BYE").length).toBe(3);
  });
});

describe("calculerEtatArbre : un tournoi joué de bout en bout", () => {
  it.each(Array.from({ length: 15 }, (_, i) => i + 2))(
    "élimination simple à %i participants : tous les matchs se jouent, l'arbre se termine",
    (n) => {
      const structure = arbre("SINGLE_ELIMINATION", n);
      const { joues, etat } = jouer(structure);

      const aJouer = [...etat.matchs.values()].filter((m) => m.statut !== "BYE").length;
      expect(joues).toHaveLength(aJouer);
      expect(etat.termine).toBe(true);
    },
  );

  it.each(Array.from({ length: 15 }, (_, i) => i + 2))(
    "double élimination à %i participants : l'arbre se termine, le reset seulement s'il est nécessaire",
    (n) => {
      const structure = arbre("DOUBLE_ELIMINATION", n);
      const { etat } = jouer(structure);

      expect(etat.termine).toBe(true);
    },
  );

  it("le favori gagne tout : il sort champion en passant par tous les tours", () => {
    const structure = arbre("SINGLE_ELIMINATION", 8);
    const { termines } = jouer(structure);

    const finale = termines.at(-1);
    expect(Object.keys(finale?.victoires ?? {})).toContain("i1");
    expect(finale?.victoires["i1"]).toBe(1);
  });

  it("le reset de la grande finale n'est joué que si le vainqueur du loser bracket gagne la première", () => {
    const structure = arbre("DOUBLE_ELIMINATION", 4);
    // Favori de bout en bout : le vainqueur du winner bracket gagne la grande finale, pas de reset.
    const { etat: sansReset } = jouer(structure);
    const reset = [...sansReset.matchs.values()].filter((m) => m.statut === "NOT_NEEDED");
    expect(reset).toHaveLength(1);
  });
});

describe("calculerEtatArbre : une correction", () => {
  const huit = () => arbre("SINGLE_ELIMINATION", 8);
  // 8 participants : R1 = ordres 1 à 4, R2 = ordres 5 et 6, finale = ordre 7.
  const premierTour = (surprise = false): MatchTermine[] => [
    { ordre: 1, victoires: surprise ? { i1: 0, i8: 1 } : { i1: 1, i8: 0 } },
    { ordre: 2, victoires: { i4: 1, i5: 0 } },
    { ordre: 3, victoires: { i2: 1, i7: 0 } },
    { ordre: 4, victoires: { i3: 1, i6: 0 } },
  ];

  it("n'est pas gênée par un résultat corrigé dont le vainqueur ne change pas", () => {
    const structure = huit();
    const avant = [...premierTour(), { ordre: 5, victoires: { i1: 1, i4: 0 } }];
    // Le score du match 1 change (2-0 au lieu de 1-0), mais i1 gagne toujours.
    const apres = avant.map((m) => (m.ordre === 1 ? { ordre: 1, victoires: { i1: 2, i8: 0 } } : m));

    expect(calculerEtatArbre(structure, apres).ok).toBe(true);
  });

  it("refuse une correction qui change le vainqueur d'un match dont la suite est jouée", () => {
    const structure = huit();
    // i1 a gagné le match 1 puis le match 5. On corrige le match 1 : c'est i8 qui l'a gagné.
    const apres = [...premierTour(true), { ordre: 5, victoires: { i1: 1, i4: 0 } }];

    const resultat = calculerEtatArbre(structure, apres);

    expect(resultat.ok).toBe(false);
    expect(!resultat.ok && resultat.erreur).toMatchObject({ code: "RESULT_MISMATCH", ordre: 5 });
    expect(!resultat.ok && resultat.erreur.message).toContain("Match d'ordre 5");
  });

  it("accepte la même correction tant que la suite n'est pas jouée : le match suivant change de participant", () => {
    const structure = huit();

    const etat = etatDe(structure, premierTour(true));

    expect(etat.matchs.get(5)?.participants).toContain("i8");
    expect(etat.matchs.get(5)?.participants).not.toContain("i1");
  });
});

describe("calculerEtatArbre : les erreurs", () => {
  it("refuse un match qui n'existe pas dans l'arbre, la base et le moteur n'étant plus d'accord", () => {
    const resultat = calculerEtatArbre(arbre("SINGLE_ELIMINATION", 4), [
      { ordre: 99, victoires: { i1: 1, i2: 0 } },
    ]);

    expect(!resultat.ok && resultat.erreur).toMatchObject({ code: "UNKNOWN_MATCH", ordre: 99 });
  });

  it("refuse un résultat pour un match dont les participants ne sont pas encore connus", () => {
    const resultat = calculerEtatArbre(arbre("SINGLE_ELIMINATION", 4), [
      { ordre: 3, victoires: { i1: 1, i2: 0 } },
    ]);

    expect(!resultat.ok && resultat.erreur.code).toBe("MATCH_NOT_READY");
  });

  it("refuse une égalité en élimination", () => {
    const resultat = calculerEtatArbre(arbre("SINGLE_ELIMINATION", 4), [
      { ordre: 1, victoires: { i1: 1, i4: 1 } },
    ]);

    expect(!resultat.ok && resultat.erreur.code).toBe("INVALID_RESULT");
  });
});

describe("estArbre", () => {
  it("distingue les arbres des autres formats", () => {
    const poules = genererStructure(config("GROUP_STAGE", { poules: 2 }), seedes(8));

    expect(poules.ok && estArbre(poules.valeur)).toBe(false);
    expect(estArbre(arbre("SINGLE_ELIMINATION", 4))).toBe(true);
    expect(estArbre(arbre("DOUBLE_ELIMINATION", 4))).toBe(true);
  });
});
