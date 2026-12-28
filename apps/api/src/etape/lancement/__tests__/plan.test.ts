import { describe, expect, it } from "vitest";
import {
  defaultSwissRounds,
  generateDoubleElimination,
  generateFfa,
  generateGroupStage,
  generateSingleElimination,
  pairSwissRound,
  type SeededParticipant,
} from "@epickem/engine";
import {
  bestOfDuTour,
  construireArbre,
  construireFfa,
  construirePoules,
  construireRondeSuisse,
  type Plan,
} from "../plan.js";

/** `n` participants nommés `p1`…`pn`, seedés dans cet ordre. */
const participants = (n: number): SeededParticipant[] =>
  Array.from({ length: n }, (_, i) => ({ participantId: `p${i + 1}`, seed: i + 1 }));

const ids = (n: number) => participants(n).map((p) => p.participantId);

const BO1 = { defaut: 1 };

/** Un résultat du moteur dont on sait qu'il a réussi. */
function reussi<T>(resultat: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!resultat.ok) throw new Error(`Le moteur a refusé : ${JSON.stringify(resultat.error)}`);
  return resultat.value;
}

/**
 * Invariants d'un plan d'arbre, vrais quel que soit le nombre de participants :
 *
 * - chaque participant est placé dans exactement un slot, dès la génération ;
 * - chaque slot encore vide reçoit exactement un participant, par un lien ;
 * - aucun lien ne vise un slot déjà occupé, ni un match absent, ni deux fois le même slot ;
 * - aucun match n'est sans issue : tout match, sauf la finale, envoie son vainqueur quelque part.
 */
function verifierArbre(
  plan: Plan,
  tous: readonly string[],
  source: string,
  /** Matchs dont les slots ne se remplissent pas par un lien : le reset de la grande finale. */
  sansLienEntrant: readonly string[] = [],
): void {
  const matchs = new Map(plan.matchs.map((m) => [m.cle, m]));
  expect(matchs.size, `${source} : clés uniques`).toBe(plan.matchs.length);
  expect(new Set(plan.matchs.map((m) => m.ordre)).size, `${source} : ordres uniques`).toBe(
    plan.matchs.length,
  );

  const places = plan.matchs.flatMap((m) => m.slots).filter((s): s is string => s !== null);
  expect(
    [...places].sort(),
    `${source} : chaque participant une fois, à la génération`,
  ).toStrictEqual([...tous].sort());

  const visees = new Map<string, number>();
  for (const match of plan.matchs) {
    for (const lien of [match.vainqueur, match.perdant]) {
      if (!lien) continue;
      const cible = matchs.get(lien.cle);
      expect(cible, `${source} : ${match.cle} vise ${lien.cle}, absent du plan`).toBeDefined();
      expect(lien.slot, `${source} : slot du lien de ${match.cle}`).toBeLessThan(
        cible?.slots.length ?? 0,
      );
      expect(
        cible?.slots[lien.slot],
        `${source} : ${match.cle} vise un slot déjà occupé de ${lien.cle}`,
      ).toBeNull();
      const cle = `${lien.cle}#${lien.slot}`;
      visees.set(cle, (visees.get(cle) ?? 0) + 1);
    }
  }
  for (const [cle, fois] of visees) {
    expect(fois, `${source} : ${cle} visé ${fois} fois`).toBe(1);
  }

  for (const match of plan.matchs) {
    match.slots.forEach((occupant, index) => {
      if (occupant === null && !sansLienEntrant.includes(match.cle)) {
        expect(
          visees.get(`${match.cle}#${index}`),
          `${source} : le slot ${index} de ${match.cle} ne recevra personne`,
        ).toBe(1);
      }
    });
  }

  // Un lien ne remonte jamais le temps : la cible se joue après sa source.
  for (const match of plan.matchs) {
    for (const lien of [match.vainqueur, match.perdant]) {
      if (!lien) continue;
      expect(
        matchs.get(lien.cle)?.ordre ?? 0,
        `${source} : ${match.cle} → ${lien.cle}`,
      ).toBeGreaterThan(match.ordre);
    }
  }
}

describe("construireArbre : élimination simple", () => {
  it("garde un plan complet de 2 à 40 participants, avec ou sans petite finale", () => {
    for (let n = 2; n <= 40; n++) {
      for (const thirdPlaceMatch of n >= 4 ? [false, true] : [false]) {
        const arbre = reussi(generateSingleElimination(participants(n), { thirdPlaceMatch }));
        const plan = construireArbre(arbre.matches, { bestOf: BO1 });

        verifierArbre(plan, ids(n), `simple n=${n} P3=${thirdPlaceMatch}`);
      }
    }
  });

  it("8 participants : 7 matchs, le premier tour est entièrement garni", () => {
    const arbre = reussi(generateSingleElimination(participants(8)));
    const plan = construireArbre(arbre.matches, { bestOf: BO1 });

    expect(plan.matchs).toHaveLength(7);
    const premierTour = plan.matchs.filter((m) => m.tour === 1);
    expect(premierTour).toHaveLength(4);
    expect(premierTour.every((m) => m.slots.every((s) => s !== null))).toBe(true);
    expect(
      plan.matchs.filter((m) => m.tour > 1).every((m) => m.slots.every((s) => s === null)),
    ).toBe(true);
  });

  it("5 participants : les exempts n'ont pas de ligne, leurs seeds sont placés au tour suivant", () => {
    const arbre = reussi(generateSingleElimination(participants(5)));
    const plan = construireArbre(arbre.matches, { bestOf: BO1 });

    // Tableau de 8, 3 exempts : un seul match au 1er tour (4 contre 5), puis 2 demi-finales et la finale.
    expect(plan.matchs.filter((m) => m.tour === 1)).toHaveLength(1);
    expect(plan.matchs).toHaveLength(4);

    const premier = plan.matchs.find((m) => m.tour === 1);
    expect([...(premier?.slots ?? [])].sort()).toStrictEqual(["p4", "p5"]);

    // Les seeds 1, 2 et 3 passent d'office : on les retrouve directement au tour 2.
    const tour2 = plan.matchs.filter((m) => m.tour === 2).flatMap((m) => m.slots);
    expect(tour2).toEqual(expect.arrayContaining(["p1", "p2", "p3"]));
  });

  it("laisse des trous dans l'ordre quand il y a des exempts", () => {
    const arbre = reussi(generateSingleElimination(participants(5)));
    const plan = construireArbre(arbre.matches, { bestOf: BO1 });
    const ordres = plan.matchs.map((m) => m.ordre).sort((a, b) => a - b);

    expect(ordres[ordres.length - 1]).toBeGreaterThan(ordres.length);
  });

  it("range tout dans le winner bracket, petite finale comprise", () => {
    const arbre = reussi(generateSingleElimination(participants(8), { thirdPlaceMatch: true }));
    const plan = construireArbre(arbre.matches, { bestOf: BO1 });

    expect(plan.matchs).toHaveLength(8);
    expect(new Set(plan.matchs.map((m) => m.bracket))).toStrictEqual(new Set(["WINNER"]));
  });

  it("envoie les perdants des demi-finales vers la petite finale", () => {
    const arbre = reussi(generateSingleElimination(participants(8), { thirdPlaceMatch: true }));
    const plan = construireArbre(arbre.matches, { bestOf: BO1 });

    const demis = plan.matchs.filter((m) => m.perdant !== null);
    expect(demis).toHaveLength(2);
    expect(new Set(demis.map((m) => m.perdant?.cle))).toStrictEqual(new Set(["P3"]));
  });

  it("applique le BO du tour, avec l'exception de l'admin", () => {
    const arbre = reussi(generateSingleElimination(participants(8)));
    const plan = construireArbre(arbre.matches, {
      bestOf: { defaut: 3, parTour: { "3": 5 } },
    });

    expect(plan.matchs.filter((m) => m.tour < 3).every((m) => m.bestOf === 3)).toBe(true);
    expect(plan.matchs.find((m) => m.tour === 3)?.bestOf).toBe(5);
  });

  it("tous les matchs sont à jouer", () => {
    const arbre = reussi(generateSingleElimination(participants(6)));
    const plan = construireArbre(arbre.matches, { bestOf: BO1 });

    expect(new Set(plan.matchs.map((m) => m.statut))).toStrictEqual(new Set(["SCHEDULED"]));
  });
});

describe("construireArbre : double élimination", () => {
  it("garde un plan complet de 2 à 40 participants, avec ou sans reset", () => {
    for (let n = 2; n <= 40; n++) {
      for (const grandFinalReset of [true, false]) {
        const arbre = reussi(generateDoubleElimination(participants(n), { grandFinalReset }));
        const plan = construireArbre(arbre.matches, {
          bestOf: BO1,
          winnerRounds: arbre.winnerRounds,
        });

        verifierArbre(plan, ids(n), `double n=${n} reset=${grandFinalReset}`, ["GF2"]);
      }
    }
  });

  it("répartit les matchs entre winner bracket, loser bracket et grande finale", () => {
    const arbre = reussi(generateDoubleElimination(participants(8)));
    const plan = construireArbre(arbre.matches, { bestOf: BO1, winnerRounds: arbre.winnerRounds });

    const parCote = (cote: string) => plan.matchs.filter((m) => m.bracket === cote);
    expect(parCote("WINNER")).toHaveLength(7);
    expect(parCote("LOSER").length).toBeGreaterThan(0);
    expect(parCote("GRAND_FINAL")).toHaveLength(2);
  });

  it("n'a de participants connus qu'au winner bracket : le loser bracket attend ses perdants", () => {
    const arbre = reussi(generateDoubleElimination(participants(8)));
    const plan = construireArbre(arbre.matches, { bestOf: BO1, winnerRounds: arbre.winnerRounds });

    const loser = plan.matchs.filter((m) => m.bracket === "LOSER");
    expect(loser.every((m) => m.slots.every((s) => s === null))).toBe(true);
  });

  it("range la grande finale au-dessus du dernier tour du winner bracket, et son reset encore au-dessus", () => {
    const arbre = reussi(generateDoubleElimination(participants(8)));
    const plan = construireArbre(arbre.matches, { bestOf: BO1, winnerRounds: arbre.winnerRounds });

    const finales = plan.matchs
      .filter((m) => m.bracket === "GRAND_FINAL")
      .sort((a, b) => a.ordre - b.ordre);
    expect(arbre.winnerRounds).toBe(3);
    expect(finales.map((m) => m.tour)).toStrictEqual([4, 5]);
  });

  it("le reset n'a aucun lien entrant : la grande finale ne le désigne pas comme match suivant", () => {
    const arbre = reussi(generateDoubleElimination(participants(8)));
    const plan = construireArbre(arbre.matches, { bestOf: BO1, winnerRounds: arbre.winnerRounds });

    // Le moteur le dit : le reset reprend les deux participants de la grande finale sous condition,
    // il n'est pas un « match suivant ». Ses slots restent vides jusqu'à ce qu'il soit nécessaire.
    const finale = plan.matchs.find((m) => m.cle === "GF");
    const reset = plan.matchs.find((m) => m.cle === "GF2");
    expect(finale?.vainqueur).toBeNull();
    expect(finale?.perdant).toBeNull();
    expect(reset?.slots).toStrictEqual([null, null]);
  });

  it("n'a pas de reset quand il est désactivé", () => {
    const arbre = reussi(generateDoubleElimination(participants(8), { grandFinalReset: false }));
    const plan = construireArbre(arbre.matches, { bestOf: BO1, winnerRounds: arbre.winnerRounds });

    expect(plan.matchs.filter((m) => m.bracket === "GRAND_FINAL")).toHaveLength(1);
  });

  it("applique le BO par tour au winner bracket et à la grande finale, pas au loser bracket", () => {
    const arbre = reussi(generateDoubleElimination(participants(8)));
    const plan = construireArbre(arbre.matches, {
      bestOf: { defaut: 1, parTour: { "3": 3, "4": 5 } },
      winnerRounds: arbre.winnerRounds,
    });

    expect(plan.matchs.find((m) => m.bracket === "WINNER" && m.tour === 3)?.bestOf).toBe(3);
    expect(plan.matchs.find((m) => m.bracket === "GRAND_FINAL" && m.tour === 4)?.bestOf).toBe(5);
    // Un BO « du tour 3 » est ambigu dans le loser bracket, qui reprend les mêmes numéros.
    expect(plan.matchs.filter((m) => m.bracket === "LOSER").every((m) => m.bestOf === 1)).toBe(
      true,
    );
  });

  it("envoie le perdant du winner bracket dans le loser bracket", () => {
    const arbre = reussi(generateDoubleElimination(participants(8)));
    const plan = construireArbre(arbre.matches, { bestOf: BO1, winnerRounds: arbre.winnerRounds });
    const parCle = new Map(plan.matchs.map((m) => [m.cle, m]));

    const perdants = plan.matchs.filter((m) => m.bracket === "WINNER" && m.perdant);
    expect(perdants.length).toBeGreaterThan(0);
    expect(perdants.every((m) => parCle.get(m.perdant?.cle ?? "")?.bracket === "LOSER")).toBe(true);
  });
});

describe("construirePoules", () => {
  const stage = (n: number, groupCount: number, legs: 1 | 2 = 1) =>
    reussi(generateGroupStage(participants(n), { groupCount, legs }));

  it("un match par rencontre, rangé dans sa poule, sans lien entre matchs", () => {
    const plan = construirePoules(stage(8, 2), BO1);

    // 2 poules de 4 : 6 matchs chacune.
    expect(plan.matchs).toHaveLength(12);
    expect(plan.matchs.filter((m) => m.groupe === 1)).toHaveLength(6);
    expect(plan.matchs.filter((m) => m.groupe === 2)).toHaveLength(6);
    expect(plan.matchs.every((m) => m.vainqueur === null && m.perdant === null)).toBe(true);
    expect(plan.matchs.every((m) => m.bracket === null)).toBe(true);
  });

  it("garnit les deux slots de chaque match, et fait jouer chacun contre tous les autres de sa poule", () => {
    const plan = construirePoules(stage(8, 2), BO1);

    for (const match of plan.matchs) {
      expect(match.slots).toHaveLength(2);
      expect(match.slots.every((s) => s !== null)).toBe(true);
    }
    const rencontres = plan.matchs.map((m) => [...m.slots].sort().join("-"));
    expect(new Set(rencontres).size).toBe(rencontres.length);
  });

  it("double les matchs avec un aller-retour", () => {
    expect(construirePoules(stage(8, 2, 2), BO1).matchs).toHaveLength(24);
  });

  it("n'écrit pas l'exempt d'une poule impaire : il n'a rien à jouer ce jour-là", () => {
    // 5 participants en une poule : 10 matchs, et chacun est exempt une journée.
    const plan = construirePoules(stage(5, 1), BO1);

    expect(plan.matchs).toHaveLength(10);
    expect(plan.matchs.every((m) => m.slots.length === 2)).toBe(true);
  });

  it("garde des ordres uniques sur toute l'étape, poules confondues", () => {
    const plan = construirePoules(stage(12, 3), BO1);

    expect(new Set(plan.matchs.map((m) => m.ordre)).size).toBe(plan.matchs.length);
  });

  it("applique le BO de la journée", () => {
    const plan = construirePoules(stage(4, 1), { defaut: 1, parTour: { "3": 3 } });

    expect(plan.matchs.filter((m) => m.tour === 3).every((m) => m.bestOf === 3)).toBe(true);
    expect(plan.matchs.filter((m) => m.tour !== 3).every((m) => m.bestOf === 1)).toBe(true);
  });
});

describe("construireRondeSuisse", () => {
  // Le nombre de rondes par défaut est toujours valide ; un nombre fixe ne l'est pas pour 2 participants.
  const premiereRonde = (n: number) =>
    reussi(
      pairSwissRound({
        participants: participants(n),
        rounds: [],
        results: {},
        options: {
          rounds: defaultSwissRounds(n),
          scoring: { win: 3, draw: 1, loss: 0 },
          tiebreakers: ["BUCHHOLZ" as const],
        },
      }),
    );

  it("une ronde de 8 : 4 matchs au tour 1, sans exempt", () => {
    const plan = construireRondeSuisse(premiereRonde(8), BO1);

    expect(plan.matchs).toHaveLength(4);
    expect(plan.matchs.every((m) => m.tour === 1 && m.slots.length === 2)).toBe(true);
    expect(plan.matchs.every((m) => m.statut === "SCHEDULED")).toBe(true);
  });

  it("l'exempt d'une ronde impaire est un match à un seul participant, déjà terminé", () => {
    const plan = construireRondeSuisse(premiereRonde(7), BO1);

    expect(plan.matchs).toHaveLength(4);
    const exempt = plan.matchs.find((m) => m.statut === "COMPLETED");
    expect(exempt?.slots).toHaveLength(1);
    expect(exempt?.slots[0]).toBe("p7");
    expect(exempt?.cle).toBe("R1-BYE");
  });

  it("range l'exempt après les vrais matchs, avec un ordre unique", () => {
    const plan = construireRondeSuisse(premiereRonde(7), BO1);

    const ordres = plan.matchs.map((m) => m.ordre);
    expect(new Set(ordres).size).toBe(ordres.length);
    expect(plan.matchs.find((m) => m.statut === "COMPLETED")?.ordre).toBe(Math.max(...ordres));
  });

  it("place chaque participant exactement une fois : dans un match ou comme exempt", () => {
    for (const n of [2, 3, 8, 9, 15, 16]) {
      const plan = construireRondeSuisse(premiereRonde(n), BO1);
      const places = plan.matchs.flatMap((m) => m.slots);

      expect([...places].sort(), `n=${n}`).toStrictEqual([...ids(n)].sort());
    }
  });

  it("ne génère que la première ronde", () => {
    expect(defaultSwissRounds(8)).toBe(3);
    expect(construireRondeSuisse(premiereRonde(8), BO1).matchs.every((m) => m.tour === 1)).toBe(
      true,
    );
  });

  it("l'exempt joue un BO1, quel que soit le BO de la ronde", () => {
    const plan = construireRondeSuisse(premiereRonde(7), { defaut: 5 });

    expect(plan.matchs.find((m) => m.statut === "COMPLETED")?.bestOf).toBe(1);
    expect(plan.matchs.filter((m) => m.statut === "SCHEDULED").every((m) => m.bestOf === 5)).toBe(
      true,
    );
  });
});

describe("construireFfa", () => {
  it("un match par lobby, avec tous ses participants dans l'ordre des slots", () => {
    const stage = reussi(generateFfa(participants(16), { lobbySize: 8, games: 3 }));
    const plan = construireFfa(stage);

    expect(plan.matchs).toHaveLength(2);
    expect(plan.matchs.every((m) => m.slots.length === 8)).toBe(true);
    expect([...plan.matchs.flatMap((m) => m.slots)].sort()).toStrictEqual([...ids(16)].sort());
  });

  it("range les lobbies par numéro, au tour 1, sans lien entre eux", () => {
    const plan = construireFfa(reussi(generateFfa(participants(20), { lobbySize: 8, games: 1 })));

    expect(plan.matchs.map((m) => m.ordre)).toStrictEqual([1, 2, 3]);
    expect(plan.matchs.every((m) => m.tour === 1)).toBe(true);
    expect(plan.matchs.every((m) => m.vainqueur === null && m.perdant === null)).toBe(true);
  });

  it("porte le nombre de manches du lobby dans bestOf", () => {
    const plan = construireFfa(reussi(generateFfa(participants(8), { lobbySize: 8, games: 4 })));

    expect(plan.matchs[0]?.bestOf).toBe(4);
  });

  it("répartit sans dépasser la taille de lobby, à un participant près", () => {
    const plan = construireFfa(reussi(generateFfa(participants(19), { lobbySize: 8, games: 1 })));
    const tailles = plan.matchs.map((m) => m.slots.length);

    expect(Math.max(...tailles)).toBeLessThanOrEqual(8);
    expect(Math.max(...tailles) - Math.min(...tailles)).toBeLessThanOrEqual(1);
  });
});

describe("bestOfDuTour", () => {
  it("renvoie l'exception du tour, sinon le BO par défaut", () => {
    const config = { defaut: 3, parTour: { "2": 5 } };

    expect(bestOfDuTour(config, 2)).toBe(5);
    expect(bestOfDuTour(config, 1)).toBe(3);
    expect(bestOfDuTour({ defaut: 1 }, 7)).toBe(1);
  });
});
