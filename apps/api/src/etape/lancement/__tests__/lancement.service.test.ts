import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { EtapeStatut, TournoiStatut } from "@prisma/client";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import type { PrismaService } from "../../../common/prisma/index.js";
import { parseConfigEtape, type ConfigEtape } from "../../etape.config.js";
import { LancementService } from "../lancement.service.js";
import { LancerEtapeInputSchema } from "../lancement.schemas.js";

/** La configuration d'un format telle qu'elle est stockée : normalisée, valeurs par défaut comprises. */
function config(format: ConfigEtape["format"], brute: unknown = {}): Record<string, unknown> {
  const lue = parseConfigEtape(format, brute);
  if (!lue.ok) throw new Error(JSON.stringify(lue.erreurs));
  return lue.valeur.config;
}

const etape = (surcharge: Record<string, unknown> = {}) => ({
  id: "e1",
  tournoiId: "t1",
  nom: "Playoffs",
  ordre: 1,
  type: "PLAYOFF",
  format: "SINGLE_ELIMINATION",
  config: config("SINGLE_ELIMINATION"),
  statut: EtapeStatut.UPCOMING,
  ...surcharge,
});

const confirmes = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `i${i + 1}` }));

function makePrisma() {
  let sequence = 0;
  const prisma = {
    $transaction: vi.fn(),
    $queryRaw: vi.fn().mockResolvedValue([{ id: "t1" }]),
    tournoi: { findUnique: vi.fn(), update: vi.fn() },
    etape: { findMany: vi.fn(), update: vi.fn() },
    inscription: { count: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    match: { create: vi.fn(), update: vi.fn() },
  };
  prisma.$transaction.mockImplementation((travail: (tx: unknown) => unknown) => travail(prisma));
  prisma.match.create.mockImplementation(() => Promise.resolve({ id: `m${(sequence += 1)}` }));
  prisma.etape.update.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve({ ...etape(), ...data }),
  );
  return prisma;
}

function prismaError(code: string): PrismaClientKnownRequestError {
  const error = Object.create(PrismaClientKnownRequestError.prototype) as {
    code: string;
    message: string;
  };
  error.code = code;
  error.message = `Prisma ${code}`;
  return error as unknown as PrismaClientKnownRequestError;
}

const erreursDe = (erreur: unknown): { code: string; field: string; message: string }[] =>
  (
    (erreur as { getResponse: () => unknown }).getResponse() as {
      errors: { code: string; field: string; message: string }[];
    }
  ).errors;

const aucun = LancerEtapeInputSchema.parse(undefined);

describe("LancementService", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let service: LancementService;

  /** Un tournoi prêt à lancer : une étape, `n` participants confirmés, aucune demande en attente. */
  const preparer = (
    n: number,
    surcharge: { etapes?: unknown[]; tournoi?: Record<string, unknown> } = {},
  ) => {
    prisma.tournoi.findUnique.mockResolvedValue({
      id: "t1",
      statut: TournoiStatut.UPCOMING,
      ...surcharge.tournoi,
    });
    prisma.etape.findMany.mockResolvedValue(surcharge.etapes ?? [etape()]);
    prisma.inscription.count.mockResolvedValue(0);
    prisma.inscription.findMany.mockResolvedValue(confirmes(n));
  };

  const matchsCrees = () =>
    prisma.match.create.mock.calls.map(
      ([appel]) =>
        (
          appel as {
            data: {
              ordre: number;
              tour: number;
              groupe: number | null;
              bracket: string | null;
              bestOf: number;
              statut: string;
              participants: { create: { slot: number; inscriptionId: string | null }[] };
            };
          }
        ).data,
    );

  const seedsEcrits = () =>
    Object.fromEntries(
      prisma.inscription.update.mock.calls.map(([appel]) => {
        const { where, data } = appel as { where: { id: string }; data: { seed: number } };
        return [where.id, data.seed];
      }),
    );

  beforeEach(() => {
    prisma = makePrisma();
    service = new LancementService(prisma as unknown as PrismaService);
  });

  describe("élimination simple", () => {
    it("génère l'arbre : un match par rencontre, seeds écrits, étape et tournoi lancés", async () => {
      preparer(4);

      const resultat = await service.lancer("t1", "e1", aucun);

      expect(resultat.participants).toBe(4);
      expect(resultat.matchs).toBe(3);
      expect(prisma.match.create).toHaveBeenCalledTimes(3);
      expect(Object.keys(seedsEcrits()).sort()).toStrictEqual(["i1", "i2", "i3", "i4"]);
      expect(Object.values(seedsEcrits()).sort()).toStrictEqual([1, 2, 3, 4]);
      expect(prisma.tournoi.update).toHaveBeenCalledWith({
        where: { id: "t1" },
        data: { statut: TournoiStatut.LIVE },
      });
      expect(resultat.etape.statut).toBe(EtapeStatut.LIVE);
    });

    it("crée les participants de chaque match avec leur slot, les slots à venir restant vides", async () => {
      preparer(4);

      await service.lancer("t1", "e1", aucun);

      const [premier, deuxieme, finale] = matchsCrees();
      expect(premier?.participants.create).toHaveLength(2);
      expect(premier?.participants.create.every((p) => p.inscriptionId !== null)).toBe(true);
      expect(deuxieme?.participants.create.every((p) => p.inscriptionId !== null)).toBe(true);
      expect(finale?.participants.create).toStrictEqual([
        { slot: 0, inscriptionId: null },
        { slot: 1, inscriptionId: null },
      ]);
    });

    it("relie chaque demi-finale à la finale une fois tous les matchs écrits", async () => {
      preparer(4);

      await service.lancer("t1", "e1", aucun);

      // m1 et m2 sont les demi-finales, m3 la finale : les liens visent les identifiants réels.
      const liens = prisma.match.update.mock.calls.map(
        ([appel]) =>
          appel as {
            where: { id: string };
            data: { matchSuivantVainqueurId: string; slotSuivantVainqueur: number };
          },
      );
      expect(liens).toHaveLength(2);
      expect(liens.map((l) => l.data.matchSuivantVainqueurId)).toStrictEqual(["m3", "m3"]);
      expect(liens.map((l) => l.data.slotSuivantVainqueur).sort()).toStrictEqual([0, 1]);
      expect(liens.map((l) => l.where.id).sort()).toStrictEqual(["m1", "m2"]);
    });

    it("n'écrit les liens qu'après avoir créé tous les matchs", async () => {
      preparer(4);
      const ordre: string[] = [];
      prisma.match.create.mockImplementation(() => {
        ordre.push("create");
        return Promise.resolve({ id: `m${ordre.length}` });
      });
      prisma.match.update.mockImplementation(() => {
        ordre.push("lien");
        return Promise.resolve({});
      });

      await service.lancer("t1", "e1", aucun);

      expect(ordre.lastIndexOf("create")).toBeLessThan(ordre.indexOf("lien"));
    });

    it("applique le BO de l'étape aux matchs", async () => {
      preparer(4, {
        etapes: [
          etape({
            config: config("SINGLE_ELIMINATION", { bestOf: { defaut: 3, parTour: { "2": 5 } } }),
          }),
        ],
      });

      await service.lancer("t1", "e1", aucun);

      const parTour = Object.fromEntries(matchsCrees().map((m) => [m.tour, m.bestOf]));
      expect(parTour).toStrictEqual({ 1: 3, 2: 5 });
    });

    it("garde un tableau jouable avec 5 participants : les exempts n'ont pas de ligne", async () => {
      preparer(5);

      const resultat = await service.lancer("t1", "e1", aucun);

      expect(resultat.matchs).toBe(4);
      const ordres = matchsCrees().map((m) => m.ordre);
      expect(new Set(ordres).size).toBe(ordres.length);
    });
  });

  describe("seeding", () => {
    it("tire une graine et la range dans la configuration de l'étape, pour pouvoir rejouer le tirage", async () => {
      preparer(4);

      await service.lancer("t1", "e1", aucun);

      const appel = prisma.etape.update.mock.calls[0]?.[0] as {
        data: { statut: string; config: { seeding: { type: string; graine: string } } };
      };
      expect(appel.data.statut).toBe(EtapeStatut.LIVE);
      expect(appel.data.config.seeding.type).toBe("RANDOM");
      expect(appel.data.config.seeding.graine).toMatch(/^[0-9a-f]{16}$/);
    });

    it("rejoue le même tirage avec la même graine", async () => {
      const avecGraine = etape({
        config: config("SINGLE_ELIMINATION", { seeding: { type: "RANDOM", graine: "finale" } }),
      });
      preparer(8, { etapes: [avecGraine] });
      await service.lancer("t1", "e1", aucun);
      const premier = seedsEcrits();

      prisma = makePrisma();
      service = new LancementService(prisma as unknown as PrismaService);
      preparer(8, { etapes: [avecGraine] });
      await service.lancer("t1", "e1", aucun);

      expect(seedsEcrits()).toStrictEqual(premier);
    });

    it("suit l'ordre manuel de l'admin", async () => {
      preparer(4, {
        etapes: [etape({ config: config("SINGLE_ELIMINATION", { seeding: { type: "MANUAL" } }) })],
      });

      await service.lancer("t1", "e1", { ordre: ["i3", "i1", "i4", "i2"] });

      expect(seedsEcrits()).toStrictEqual({ i3: 1, i1: 2, i4: 3, i2: 4 });
    });

    it("ne range pas de graine dans la configuration quand l'ordre est manuel", async () => {
      preparer(4, {
        etapes: [etape({ config: config("SINGLE_ELIMINATION", { seeding: { type: "MANUAL" } }) })],
      });

      await service.lancer("t1", "e1", { ordre: ["i1", "i2", "i3", "i4"] });

      const appel = prisma.etape.update.mock.calls[0]?.[0] as {
        data: { config: { seeding: Record<string, unknown> } };
      };
      expect(appel.data.config.seeding).toStrictEqual({ type: "MANUAL" });
    });

    it("refuse (400) un seeding manuel sans ordre, sans rien écrire", async () => {
      preparer(4, {
        etapes: [etape({ config: config("SINGLE_ELIMINATION", { seeding: { type: "MANUAL" } }) })],
      });

      const erreur: unknown = await service.lancer("t1", "e1", aucun).catch((e: unknown) => e);

      expect(erreur).toBeInstanceOf(BadRequestException);
      expect(erreursDe(erreur)[0]?.code).toBe("ORDRE_REQUIS");
      expect(prisma.match.create).not.toHaveBeenCalled();
      expect(prisma.inscription.update).not.toHaveBeenCalled();
      expect(prisma.tournoi.update).not.toHaveBeenCalled();
    });

    it("refuse (400) un ordre qui nomme quelqu'un qui n'est pas confirmé", async () => {
      preparer(4, {
        etapes: [etape({ config: config("SINGLE_ELIMINATION", { seeding: { type: "MANUAL" } }) })],
      });

      const erreur: unknown = await service
        .lancer("t1", "e1", { ordre: ["i1", "i2", "i3", "fantome"] })
        .catch((e: unknown) => e);

      expect(erreursDe(erreur)[0]?.code).toBe("UNKNOWN_PARTICIPANT");
    });

    it("sème par classement avec les valeurs de l'admin", async () => {
      preparer(4, {
        etapes: [
          etape({
            config: config("SINGLE_ELIMINATION", {
              seeding: { type: "RANKING", direction: "DESC" },
            }),
          }),
        ],
      });

      await service.lancer("t1", "e1", { valeurs: { i1: 1500, i2: 1900, i3: 1700, i4: 1100 } });

      expect(seedsEcrits()).toStrictEqual({ i2: 1, i3: 2, i1: 3, i4: 4 });
    });
  });

  describe("autres formats", () => {
    it("poules : les matchs portent le numéro de leur poule", async () => {
      preparer(8, {
        etapes: [
          etape({
            format: "GROUP_STAGE",
            type: "GROUP_STAGE",
            config: config("GROUP_STAGE", { poules: 2 }),
          }),
        ],
      });

      const resultat = await service.lancer("t1", "e1", aucun);

      expect(resultat.matchs).toBe(12);
      const parPoule = (n: number) => matchsCrees().filter((m) => m.groupe === n).length;
      expect([parPoule(1), parPoule(2)]).toStrictEqual([6, 6]);
      expect(prisma.match.update).not.toHaveBeenCalled();
    });

    it("ronde suisse : seule la 1re ronde est écrite, et le nombre de rondes est fixé dans la config", async () => {
      preparer(7, {
        etapes: [etape({ format: "SWISS", config: config("SWISS") })],
      });

      const resultat = await service.lancer("t1", "e1", aucun);

      // 7 participants : 3 matchs, plus l'exempt de la ronde.
      expect(resultat.matchs).toBe(4);
      expect(matchsCrees().every((m) => m.tour === 1)).toBe(true);
      const appel = prisma.etape.update.mock.calls[0]?.[0] as {
        data: { config: { rondes: number } };
      };
      expect(appel.data.config.rondes).toBe(3);
    });

    it("ronde suisse : l'exempt est un match terminé à un seul participant", async () => {
      preparer(7, { etapes: [etape({ format: "SWISS", config: config("SWISS") })] });

      await service.lancer("t1", "e1", aucun);

      const exempt = matchsCrees().find((m) => m.statut === "COMPLETED");
      expect(exempt?.participants.create).toHaveLength(1);
    });

    it("FFA : un match par lobby, avec le nombre de manches", async () => {
      preparer(16, {
        etapes: [
          etape({
            format: "FFA",
            config: config("FFA", { tailleLobby: 8, manches: 3, pointsPlacement: [10, 6, 3] }),
          }),
        ],
      });

      const resultat = await service.lancer("t1", "e1", aucun);

      expect(resultat.matchs).toBe(2);
      expect(matchsCrees().every((m) => m.bestOf === 3 && m.participants.create.length === 8)).toBe(
        true,
      );
    });

    it("double élimination : relie aussi les perdants vers le loser bracket", async () => {
      preparer(8, {
        etapes: [etape({ format: "DOUBLE_ELIMINATION", config: config("DOUBLE_ELIMINATION") })],
      });

      await service.lancer("t1", "e1", aucun);

      const liensPerdant = prisma.match.update.mock.calls.filter(
        ([appel]) =>
          (appel as { data: { matchSuivantPerdantId?: string } }).data.matchSuivantPerdantId !==
          undefined,
      );
      expect(liensPerdant.length).toBeGreaterThan(0);
      expect(matchsCrees().some((m) => m.bracket === "LOSER")).toBe(true);
    });
  });

  describe("conditions de lancement", () => {
    it("verrouille le tournoi avant de rien lire", async () => {
      preparer(4);
      const ordre: string[] = [];
      prisma.$queryRaw.mockImplementation(() => {
        ordre.push("verrou");
        return Promise.resolve([{ id: "t1" }]);
      });
      prisma.inscription.findMany.mockImplementation(() => {
        ordre.push("participants");
        return Promise.resolve(confirmes(4));
      });

      await service.lancer("t1", "e1", aucun);

      expect(ordre[0]).toBe("verrou");
      expect(ordre).toContain("participants");
    });

    it("ouvre une transaction avec un délai assez long pour un grand arbre", async () => {
      preparer(4);

      await service.lancer("t1", "e1", aucun);

      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 60_000 });
    });

    it("peut lancer un tournoi encore en brouillon : rien dans l'API ne le publie", async () => {
      preparer(4, { tournoi: { statut: TournoiStatut.DRAFT } });

      await expect(service.lancer("t1", "e1", aucun)).resolves.toBeDefined();
    });

    it("répond 404 pour un tournoi inconnu, sans le lire", async () => {
      prisma.$queryRaw.mockResolvedValue([]);

      await expect(service.lancer("nope", "e1", aucun)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.tournoi.findUnique).not.toHaveBeenCalled();
    });

    it("répond 404 pour une étape d'un autre tournoi", async () => {
      preparer(4);

      await expect(service.lancer("t1", "autre", aucun)).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each([TournoiStatut.COMPLETED, TournoiStatut.ARCHIVED])(
      "refuse (409) un tournoi %s",
      async (statut) => {
        preparer(4, { tournoi: { statut } });

        await expect(service.lancer("t1", "e1", aucun)).rejects.toThrow("terminé");
      },
    );

    it.each([EtapeStatut.LIVE, EtapeStatut.COMPLETED])(
      "refuse (409) une étape déjà %s : on ne relance pas",
      async (statut) => {
        preparer(4, { etapes: [etape({ statut })] });

        await expect(service.lancer("t1", "e1", aucun)).rejects.toThrow("déjà lancée");
        expect(prisma.match.create).not.toHaveBeenCalled();
      },
    );

    it("refuse (409) une étape qui n'est pas la première, et dit pourquoi", async () => {
      preparer(4, {
        etapes: [
          etape({
            id: "e1",
            config: config("SINGLE_ELIMINATION", { qualification: { parGroupe: 4 } }),
          }),
          etape({ id: "e2", ordre: 2, nom: "Finale" }),
        ],
      });

      await expect(service.lancer("t1", "e2", aucun)).rejects.toThrow(
        "Seule la première étape se lance",
      );
    });

    it("refuse (409) tant qu'il reste des demandes d'inscription en attente, avec leur nombre", async () => {
      preparer(4);
      prisma.inscription.count.mockResolvedValue(3);

      await expect(service.lancer("t1", "e1", aucun)).rejects.toThrow("3 demande(s)");
      expect(prisma.match.create).not.toHaveBeenCalled();
    });

    it("refuse (409) avec un seul participant, en citant le problème de cohérence", async () => {
      preparer(1);

      const erreur: unknown = await service.lancer("t1", "e1", aucun).catch((e: unknown) => e);

      expect(erreur).toBeInstanceOf(ConflictException);
      expect(erreursDe(erreur).map((e) => e.code)).toContain("PARTICIPANTS_INSUFFISANTS");
      expect(prisma.match.create).not.toHaveBeenCalled();
    });

    it("refuse (409) quand l'étape qui suit n'a pas de qualification définie", async () => {
      preparer(8, { etapes: [etape(), etape({ id: "e2", ordre: 2, nom: "Finale" })] });

      const erreur: unknown = await service.lancer("t1", "e1", aucun).catch((e: unknown) => e);

      expect(erreursDe(erreur).map((e) => e.code)).toContain("QUALIFICATION_MANQUANTE");
    });

    it("refuse (409) quand les qualifiés dépassent les participants : la vérification du vrai nombre", async () => {
      preparer(6, {
        etapes: [
          etape({
            format: "SWISS",
            config: config("SWISS", { qualification: { parGroupe: 8 } }),
          }),
          etape({ id: "e2", ordre: 2, nom: "Finale" }),
        ],
      });

      const erreur: unknown = await service.lancer("t1", "e1", aucun).catch((e: unknown) => e);

      expect(erreursDe(erreur).map((e) => e.code)).toContain(
        "QUALIFIES_SUPERIEURS_AUX_PARTICIPANTS",
      );
    });

    it("ne bloque pas sur un simple avertissement", async () => {
      // Une qualification sur la dernière étape : sans effet, mais pas une raison de ne pas lancer.
      preparer(4, {
        etapes: [
          etape({ config: config("SINGLE_ELIMINATION", { qualification: { parGroupe: 2 } }) }),
        ],
      });

      await expect(service.lancer("t1", "e1", aucun)).resolves.toBeDefined();
    });

    it("ne compte que les participants confirmés : les autres ne jouent pas", async () => {
      preparer(4);

      await service.lancer("t1", "e1", aucun);

      expect(prisma.inscription.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tournoiId: "t1", statut: "CONFIRMED" },
          orderBy: [{ inscritAt: "asc" }, { id: "asc" }],
        }) as unknown,
      );
    });

    it("traduit une collision d'unicité en 409", async () => {
      preparer(4);
      prisma.match.create.mockRejectedValue(prismaError("P2002"));

      await expect(service.lancer("t1", "e1", aucun)).rejects.toThrow("rechargez");
    });
  });
});
