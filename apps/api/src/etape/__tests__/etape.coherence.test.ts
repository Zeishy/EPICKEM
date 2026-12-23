import { describe, expect, it } from "vitest";
import type { TournoiFormat } from "@prisma/client";
import {
  estPret,
  sontBloquants,
  verifierCoherence,
  type CodeProbleme,
  type EtapeAVerifier,
} from "../etape.coherence.js";

let ordre = 0;
/** Une étape dont la configuration est donnée telle qu'enregistrée (avec ses valeurs par défaut). */
function etape(
  nom: string,
  format: TournoiFormat,
  config: Record<string, unknown>,
  position = (ordre += 1),
): EtapeAVerifier {
  return { ordre: position, nom, format, config };
}

const poules = (nombre: number, qualification?: Record<string, unknown>) =>
  etape("Poules", "GROUP_STAGE", { poules: nombre, ...(qualification && { qualification }) }, 1);
const elimination = (config: Record<string, unknown> = {}, position = 2) =>
  etape("Playoffs", "SINGLE_ELIMINATION", config, position);

const codes = (problemes: ReturnType<typeof verifierCoherence>): CodeProbleme[] =>
  problemes.map((p) => p.code);

describe("verifierCoherence : enchaînement sans nombre de participants", () => {
  it("accepte poules puis playoffs, 2 qualifiés par poule", () => {
    const problemes = verifierCoherence([poules(4, { parGroupe: 2 }), elimination()]);

    expect(problemes).toStrictEqual([]);
    expect(estPret(problemes)).toBe(true);
  });

  it("signale un tournoi sans étape comme à compléter", () => {
    const problemes = verifierCoherence([]);

    expect(codes(problemes)).toStrictEqual(["AUCUNE_ETAPE"]);
    expect(estPret(problemes)).toBe(false);
    expect(sontBloquants(problemes)).toHaveLength(0);
  });

  it("accepte une étape unique sans qualification", () => {
    expect(verifierCoherence([elimination({}, 1)])).toStrictEqual([]);
  });

  it("signale une étape suivie d'une autre sans qualification : à compléter, pas bloquant", () => {
    const problemes = verifierCoherence([poules(4), elimination()]);

    expect(codes(problemes)).toStrictEqual(["QUALIFICATION_MANQUANTE"]);
    expect(problemes[0]?.gravite).toBe("A_COMPLETER");
    expect(sontBloquants(problemes)).toHaveLength(0);
    expect(estPret(problemes)).toBe(false);
  });

  it("avertit d'une qualification sur la dernière étape, sans bloquer le lancement", () => {
    const problemes = verifierCoherence([poules(2, { parGroupe: 1 })]);

    expect(codes(problemes)).toStrictEqual(["QUALIFICATION_INUTILE"]);
    expect(problemes[0]?.gravite).toBe("AVERTISSEMENT");
    expect(estPret(problemes)).toBe(true);
  });

  it("refuse un seul qualifié pour alimenter l'étape suivante", () => {
    // 1 poule, 1 qualifié : une étape suivante ne peut pas se jouer à un.
    const problemes = verifierCoherence([poules(1, { parGroupe: 1 }), elimination()]);

    expect(codes(problemes)).toContain("QUALIFIES_INSUFFISANTS");
  });

  it("propage le nombre de qualifiés à l'étape suivante : 4 qualifiés ne remplissent pas 3 poules", () => {
    const problemes = verifierCoherence([
      poules(2, { parGroupe: 2 }),
      etape("Poules finales", "GROUP_STAGE", { poules: 3 }, 2),
    ]);

    expect(codes(problemes)).toStrictEqual(["POULES_TROP_NOMBREUSES"]);
    expect(problemes[0]?.etape).toBe(2);
    expect(problemes[0]?.gravite).toBe("ERREUR");
  });

  it("refuse une petite finale quand l'étape précédente ne qualifie que 2 participants", () => {
    const problemes = verifierCoherence([
      etape("Suisse", "SWISS", { qualification: { parGroupe: 2 } }, 1),
      elimination({ petiteFinale: true }),
    ]);

    expect(codes(problemes)).toStrictEqual(["PETITE_FINALE_PARTICIPANTS"]);
  });

  it("accepte la petite finale à 4 qualifiés", () => {
    expect(
      verifierCoherence([
        etape("Suisse", "SWISS", { qualification: { parGroupe: 4 } }, 1),
        elimination({ petiteFinale: true }),
      ]),
    ).toStrictEqual([]);
  });

  it("refuse plus de rondes suisses que l'étape précédente ne laisse de participants", () => {
    // 4 qualifiés (pair) : 3 rondes au plus.
    const problemes = verifierCoherence([
      etape("Élimination", "SINGLE_ELIMINATION", { qualification: { parGroupe: 4 } }, 1),
      etape("Suisse", "SWISS", { rondes: 5 }, 2),
    ]);

    expect(codes(problemes)).toStrictEqual(["TROP_DE_RONDES"]);
  });

  it("ignore les étapes en aval quand le nombre de qualifiés n'est pas connu", () => {
    // Pas de qualification sur l'étape 1 : on ne sait pas combien arrivent en étape 2.
    const problemes = verifierCoherence([
      poules(2),
      etape("Poules finales", "GROUP_STAGE", { poules: 50 }, 2),
    ]);

    expect(codes(problemes)).toStrictEqual(["QUALIFICATION_MANQUANTE"]);
  });
});

describe("verifierCoherence : placement croisé", () => {
  it("accepte le croisé à 2 qualifiés par groupe, groupes en puissance de 2, avant une élimination", () => {
    expect(
      verifierCoherence([poules(4, { parGroupe: 2, seeding: "CROSS" }), elimination()]),
    ).toStrictEqual([]);
  });

  it("refuse le croisé avec 3 poules (pas une puissance de 2)", () => {
    const problemes = verifierCoherence([
      poules(3, { parGroupe: 2, seeding: "CROSS" }),
      elimination(),
    ]);

    expect(codes(problemes)).toStrictEqual(["CROISE_NON_APPLICABLE"]);
  });

  it("refuse le croisé avec 3 qualifiés par poule", () => {
    const problemes = verifierCoherence([
      poules(2, { parGroupe: 3, seeding: "CROSS" }),
      elimination(),
    ]);

    expect(codes(problemes)).toContain("CROISE_NON_APPLICABLE");
  });

  it("refuse le croisé quand l'étape suivante n'est pas une élimination", () => {
    const problemes = verifierCoherence([
      poules(4, { parGroupe: 2, seeding: "CROSS" }),
      etape("Suisse", "SWISS", {}, 2),
    ]);

    expect(codes(problemes)).toStrictEqual(["CROISE_FORMAT_SUIVANT"]);
  });
});

describe("verifierCoherence : avec le nombre de participants", () => {
  it("refuse plus de qualifiés que de participants", () => {
    // Ronde suisse de 6 participants qui en qualifie 8.
    const problemes = verifierCoherence(
      [etape("Suisse", "SWISS", { qualification: { parGroupe: 8 } }, 1), elimination()],
      { participants: 6 },
    );

    expect(codes(problemes)).toStrictEqual(["QUALIFIES_SUPERIEURS_AUX_PARTICIPANTS"]);
    expect(problemes[0]?.message).toContain("8 qualifiés pour 6 participants");
  });

  it("accepte autant de qualifiés que de participants", () => {
    expect(
      verifierCoherence(
        [etape("Suisse", "SWISS", { qualification: { parGroupe: 6 } }, 1), elimination()],
        { participants: 6 },
      ),
    ).toStrictEqual([]);
  });

  it("refuse plus de qualifiés par poule que la plus petite poule n'a de participants", () => {
    // 7 participants en 3 poules : la plus petite en a 2, on ne peut pas en qualifier 3.
    const problemes = verifierCoherence([poules(3, { parGroupe: 3 }), elimination()], {
      participants: 7,
    });

    expect(codes(problemes)).toStrictEqual(["QUALIFIES_SUPERIEURS_AU_GROUPE"]);
  });

  it("refuse plus de poules qu'il n'en tient avec 2 participants minimum", () => {
    const problemes = verifierCoherence([poules(5)], { participants: 9 });

    expect(codes(problemes)).toStrictEqual(["POULES_TROP_NOMBREUSES"]);
  });

  it("refuse un tournoi à un seul participant", () => {
    const problemes = verifierCoherence([elimination({}, 1)], { participants: 1 });

    expect(codes(problemes)).toStrictEqual(["PARTICIPANTS_INSUFFISANTS"]);
  });

  it("refuse la petite finale avec 3 participants", () => {
    const problemes = verifierCoherence([elimination({ petiteFinale: true }, 1)], {
      participants: 3,
    });

    expect(codes(problemes)).toStrictEqual(["PETITE_FINALE_PARTICIPANTS"]);
  });

  it("refuse plus de rondes suisses qu'il n'est possible : 6 rondes pour 6 participants, le maximum est 5", () => {
    const problemes = verifierCoherence([etape("Suisse", "SWISS", { rondes: 6 }, 1)], {
      participants: 6,
    });

    expect(codes(problemes)).toStrictEqual(["TROP_DE_RONDES"]);
    expect(problemes[0]?.message).toContain("le maximum est 5");
  });

  it("autorise autant de rondes que de participants quand ils sont en nombre impair", () => {
    expect(
      verifierCoherence([etape("Suisse", "SWISS", { rondes: 7 }, 1)], { participants: 7 }),
    ).toStrictEqual([]);
  });

  it("vérifie les étapes suivantes avec les qualifiés, pas avec les participants de départ", () => {
    // 16 participants, 2 qualifiés : l'élimination suivante a 2 entrants, pas 16.
    const problemes = verifierCoherence(
      [
        etape("Suisse", "SWISS", { qualification: { parGroupe: 2 } }, 1),
        elimination({ petiteFinale: true }),
      ],
      { participants: 16 },
    );

    expect(codes(problemes)).toStrictEqual(["PETITE_FINALE_PARTICIPANTS"]);
  });
});

describe("verifierCoherence : robustesse", () => {
  it("signale une configuration illisible sans planter, et ne juge pas l'aval", () => {
    const problemes = verifierCoherence([
      etape("Poules", "GROUP_STAGE", { poules: "beaucoup" }, 1),
      etape("Finale", "GROUP_STAGE", { poules: 50 }, 2),
    ]);

    expect(codes(problemes)).toStrictEqual(["CONFIG_ILLISIBLE"]);
    expect(problemes[0]?.gravite).toBe("ERREUR");
  });

  it("ne dépend pas de l'ordre dans lequel les étapes sont fournies", () => {
    const etapes = [poules(4, { parGroupe: 2 }), elimination()];

    expect(verifierCoherence([...etapes].reverse())).toStrictEqual(verifierCoherence(etapes));
  });

  it("nomme l'étape fautive dans le message", () => {
    const [probleme] = verifierCoherence([poules(1, { parGroupe: 1 }), elimination()]);

    expect(probleme?.message).toContain("« Poules »");
    expect(probleme?.etape).toBe(1);
  });
});
