import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { EtapeStatut, TournoiStatut } from "@prisma/client";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import type { PrismaService } from "../../common/prisma/index.js";
import type { TournoiService } from "../../tournoi/tournoi.service.js";
import { EtapeService } from "../etape.service.js";
import { CreateEtapeInputSchema, UpdateEtapeInputSchema } from "../etape.schemas.js";

type Rangee = {
  id: string;
  tournoiId: string;
  nom: string;
  ordre: number;
  type: string;
  format: string;
  config: Record<string, unknown>;
  statut: EtapeStatut;
  modePronostic: null;
  commenceAt: null;
  termineAt: null;
};

const rangee = (id: string, ordre: number, surcharge: Partial<Rangee> = {}): Rangee => ({
  id,
  tournoiId: "t1",
  nom: `Étape ${ordre}`,
  ordre,
  type: "PLAYOFF",
  format: "SINGLE_ELIMINATION",
  config: {},
  statut: EtapeStatut.UPCOMING,
  modePronostic: null,
  commenceAt: null,
  termineAt: null,
  ...surcharge,
});

/** Poules qui qualifient `parGroupe` participants par poule. */
const poules = (id: string, ordre: number, nombre: number, parGroupe?: number): Rangee =>
  rangee(id, ordre, {
    nom: "Poules",
    type: "GROUP_STAGE",
    format: "GROUP_STAGE",
    config: { poules: nombre, ...(parGroupe && { qualification: { parGroupe } }) },
  });

function makePrisma() {
  const prisma = {
    tournoi: { findUnique: vi.fn() },
    etape: { findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    $transaction: vi.fn(),
  };
  // Une transaction interactive : le travail reçoit le même client.
  prisma.$transaction.mockImplementation((travail: (tx: unknown) => unknown) => travail(prisma));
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

/** Les `{ id, ordre }` écrits par les appels `etape.update`, dans l'ordre. */
const ecritures = (prisma: ReturnType<typeof makePrisma>) =>
  prisma.etape.update.mock.calls.map(
    ([appel]) => appel as { where: { id: string }; data: { ordre?: number } },
  );

const erreursDe = (erreur: unknown): { code: string; field: string }[] =>
  ((erreur as BadRequestException).getResponse() as { errors: { code: string; field: string }[] })
    .errors;

describe("EtapeService", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let tournoiService: { getTournoiById: ReturnType<typeof vi.fn> };
  let service: EtapeService;

  beforeEach(() => {
    prisma = makePrisma();
    tournoiService = { getTournoiById: vi.fn() };
    service = new EtapeService(
      prisma as unknown as PrismaService,
      tournoiService as unknown as TournoiService,
    );
    prisma.tournoi.findUnique.mockResolvedValue({ id: "t1", statut: TournoiStatut.DRAFT });
  });

  const nouvelleEtape = (surcharge: Record<string, unknown> = {}) =>
    CreateEtapeInputSchema.parse({
      nom: "Playoffs",
      type: "PLAYOFF",
      format: "SINGLE_ELIMINATION",
      ...surcharge,
    });

  describe("listEtapes", () => {
    it("répond 404 quand le tournoi est invisible pour l'appelant, comme le tournoi lui-même", async () => {
      tournoiService.getTournoiById.mockResolvedValue(null);

      await expect(service.listEtapes("t1")).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.etape.findMany).not.toHaveBeenCalled();
    });

    it("liste les étapes dans l'ordre, après avoir passé l'utilisateur à la règle de visibilité", async () => {
      const admin = { id: "a", email: "a@x", pseudo: "a", role: "ADMIN" as const };
      tournoiService.getTournoiById.mockResolvedValue({ id: "t1" });
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1)]);

      await service.listEtapes("t1", admin);

      expect(tournoiService.getTournoiById).toHaveBeenCalledWith("t1", admin);
      expect(prisma.etape.findMany).toHaveBeenCalledWith({
        where: { tournoiId: "t1" },
        orderBy: { ordre: "asc" },
      });
    });
  });

  describe("createEtape", () => {
    it("ajoute en dernier par défaut, avec la configuration complétée", async () => {
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1), rangee("e2", 2)]);
      prisma.etape.create.mockResolvedValue(rangee("e3", 3));

      await service.createEtape("t1", nouvelleEtape());

      expect(prisma.etape.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tournoiId: "t1",
          ordre: 3,
          format: "SINGLE_ELIMINATION",
          config: expect.objectContaining({
            petiteFinale: false,
            bestOf: { defaut: 1 },
          }) as unknown,
        }) as unknown,
      });
      expect(prisma.etape.update).not.toHaveBeenCalled();
    });

    it("insère à une position et décale les suivantes du dernier au premier", async () => {
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1), rangee("e2", 2), rangee("e3", 3)]);
      prisma.etape.create.mockResolvedValue(rangee("n", 2));

      await service.createEtape("t1", nouvelleEtape({ ordre: 2 }));

      // e3 avant e2, sans quoi e2 prendrait la place encore occupée par e3 : l'unicité
      // (tournoi, ordre) serait violée en cours de route.
      expect(ecritures(prisma)).toStrictEqual([
        { where: { id: "e3" }, data: { ordre: 4 } },
        { where: { id: "e2" }, data: { ordre: 3 } },
      ]);
      expect(prisma.etape.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ ordre: 2 }) as unknown,
      });
    });

    it("refuse une position au-delà de la fin", async () => {
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1)]);

      await expect(service.createEtape("t1", nouvelleEtape({ ordre: 5 }))).rejects.toThrow(
        "entre 1 et 2",
      );
      expect(prisma.etape.create).not.toHaveBeenCalled();
    });

    it("répond 404 pour un tournoi inconnu", async () => {
      prisma.tournoi.findUnique.mockResolvedValue(null);

      await expect(service.createEtape("nope", nouvelleEtape())).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it.each([TournoiStatut.LIVE, TournoiStatut.COMPLETED, TournoiStatut.ARCHIVED])(
      "refuse (409) quand le tournoi est %s",
      async (statut) => {
        prisma.tournoi.findUnique.mockResolvedValue({ id: "t1", statut });
        prisma.etape.findMany.mockResolvedValue([]);

        await expect(service.createEtape("t1", nouvelleEtape())).rejects.toBeInstanceOf(
          ConflictException,
        );
        expect(prisma.etape.create).not.toHaveBeenCalled();
      },
    );

    it("refuse (409) dès qu'une étape a démarré, même si le tournoi est encore à venir", async () => {
      prisma.tournoi.findUnique.mockResolvedValue({ id: "t1", statut: TournoiStatut.UPCOMING });
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1, { statut: EtapeStatut.LIVE })]);

      await expect(service.createEtape("t1", nouvelleEtape())).rejects.toThrow(
        "ne se modifient plus",
      );
    });

    it("refuse un enchaînement incohérent, en nommant l'étape et le code", async () => {
      // Étape 1 : 4 poules, 1 qualifié par poule = 4. Ajouter 3 poules à 4 entrants est impossible.
      prisma.etape.findMany.mockResolvedValue([poules("e1", 1, 4, 1)]);

      const erreur: unknown = await service
        .createEtape(
          "t1",
          CreateEtapeInputSchema.parse({
            nom: "Poules finales",
            type: "GROUP_STAGE",
            format: "GROUP_STAGE",
            config: { poules: 3 },
          }),
        )
        .catch((e: unknown) => e);

      expect(erreur).toBeInstanceOf(BadRequestException);
      expect(erreursDe(erreur)).toStrictEqual([
        {
          field: "etapes[2]",
          code: "POULES_TROP_NOMBREUSES",
          message: expect.stringContaining("Poules finales") as unknown,
        },
      ]);
      expect(prisma.etape.create).not.toHaveBeenCalled();
      expect(prisma.etape.update).not.toHaveBeenCalled();
    });

    it("n'écrit rien du tout quand la validation échoue : pas de décalage orphelin", async () => {
      prisma.etape.findMany.mockResolvedValue([poules("e1", 1, 4, 1), rangee("e2", 2)]);

      await expect(
        service.createEtape(
          "t1",
          CreateEtapeInputSchema.parse({
            nom: "Poules",
            type: "GROUP_STAGE",
            format: "GROUP_STAGE",
            config: { poules: 9 },
            ordre: 2,
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.etape.update).not.toHaveBeenCalled();
    });

    it("traduit une collision d'ordre (deux admins en même temps) en 409", async () => {
      prisma.etape.findMany.mockResolvedValue([]);
      prisma.etape.create.mockRejectedValue(prismaError("P2002"));

      await expect(service.createEtape("t1", nouvelleEtape())).rejects.toThrow("rechargez");
    });
  });

  describe("updateEtape", () => {
    it("remplace la configuration, normalisée, sans fusion avec l'ancienne", async () => {
      prisma.etape.findMany.mockResolvedValue([
        rangee("e1", 1, { config: { petiteFinale: true, bestOf: { defaut: 5 } } }),
      ]);
      prisma.etape.update.mockResolvedValue(rangee("e1", 1));

      await service.updateEtape(
        "t1",
        "e1",
        UpdateEtapeInputSchema.parse({ config: { bestOf: { defaut: 3 } } }),
      );

      const { data } = ecritures(prisma)[0] as unknown as { data: { config: unknown } };
      expect(data.config).toMatchObject({ petiteFinale: false, bestOf: { defaut: 3 } });
    });

    it("n'écrit que les champs fournis", async () => {
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1)]);
      prisma.etape.update.mockResolvedValue(rangee("e1", 1));

      await service.updateEtape("t1", "e1", UpdateEtapeInputSchema.parse({ nom: "Demi-finales" }));

      expect(prisma.etape.update).toHaveBeenCalledWith({
        where: { id: "e1" },
        data: { nom: "Demi-finales" },
      });
    });

    it("répond 404 pour une étape d'un autre tournoi", async () => {
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1)]);

      await expect(
        service.updateEtape("t1", "autre", UpdateEtapeInputSchema.parse({ nom: "x" })),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("valide la configuration contre le nouveau format, et nomme le champ fautif", async () => {
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1)]);

      const erreur: unknown = await service
        .updateEtape(
          "t1",
          "e1",
          UpdateEtapeInputSchema.parse({ format: "GROUP_STAGE", config: { petiteFinale: true } }),
        )
        .catch((e: unknown) => e);

      expect(erreur).toBeInstanceOf(BadRequestException);
      expect(erreursDe(erreur).map((e) => e.field)).toContain("config.poules");
      expect(prisma.etape.update).not.toHaveBeenCalled();
    });

    it("valide la configuration contre le format actuel quand il ne change pas", async () => {
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1)]);

      await expect(
        service.updateEtape("t1", "e1", UpdateEtapeInputSchema.parse({ config: { poules: 4 } })),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("refuse une date de début qui dépasse la fin déjà enregistrée", async () => {
      prisma.etape.findMany.mockResolvedValue([
        rangee("e1", 1, { termineAt: new Date("2027-01-10") as unknown as null }),
      ]);

      await expect(
        service.updateEtape(
          "t1",
          "e1",
          UpdateEtapeInputSchema.parse({ commenceAt: "2027-01-20T00:00:00Z" }),
        ),
      ).rejects.toThrow("antérieure");
    });

    it("refuse de rendre l'enchaînement incohérent", async () => {
      // Étape 1 qualifie 4 ; l'étape 2 est une élimination avec petite finale (4 entrants : valide).
      prisma.etape.findMany.mockResolvedValue([
        poules("e1", 1, 2, 2),
        rangee("e2", 2, { config: { petiteFinale: true } }),
      ]);

      // Réduire à 1 qualifié par poule (2 en tout) casse la petite finale.
      const erreur: unknown = await service
        .updateEtape(
          "t1",
          "e1",
          UpdateEtapeInputSchema.parse({ config: { poules: 2, qualification: { parGroupe: 1 } } }),
        )
        .catch((e: unknown) => e);

      expect(erreursDe(erreur).map((e) => e.code)).toContain("PETITE_FINALE_PARTICIPANTS");
      expect(prisma.etape.update).not.toHaveBeenCalled();
    });

    it("ne bloque pas sur une erreur qui existait déjà : on doit pouvoir réparer autre chose", async () => {
      // L'enchaînement est déjà cassé (3 poules pour 4 qualifiés). Renommer l'étape 2 reste permis.
      prisma.etape.findMany.mockResolvedValue([
        poules("e1", 1, 4, 1),
        rangee("e2", 2, {
          nom: "Poules finales",
          type: "GROUP_STAGE",
          format: "GROUP_STAGE",
          config: { poules: 3 },
        }),
      ]);
      prisma.etape.update.mockResolvedValue(rangee("e2", 2));

      await expect(
        service.updateEtape("t1", "e2", UpdateEtapeInputSchema.parse({ type: "PLAYOFF" })),
      ).resolves.toBeDefined();
    });

    it("laisse corriger l'erreur existante", async () => {
      prisma.etape.findMany.mockResolvedValue([
        poules("e1", 1, 4, 1),
        rangee("e2", 2, {
          nom: "Poules finales",
          type: "GROUP_STAGE",
          format: "GROUP_STAGE",
          config: { poules: 3 },
        }),
      ]);
      prisma.etape.update.mockResolvedValue(rangee("e2", 2));

      await expect(
        service.updateEtape("t1", "e2", UpdateEtapeInputSchema.parse({ config: { poules: 2 } })),
      ).resolves.toBeDefined();
    });
  });

  describe("reorderEtapes", () => {
    const trois = () => [rangee("e1", 1), rangee("e2", 2), rangee("e3", 3)];

    it("réordonne en deux temps pour ne jamais violer l'unicité (tournoi, ordre)", async () => {
      prisma.etape.findMany.mockResolvedValue(trois());

      await service.reorderEtapes("t1", ["e3", "e1", "e2"]);

      const ordres = ecritures(prisma).map((e) => e.data.ordre);
      // D'abord uniquement des ordres négatifs, puis uniquement les définitifs.
      expect(ordres.slice(0, 3).every((o) => (o ?? 0) < 0)).toBe(true);
      expect([...ordres.slice(3)].sort()).toStrictEqual([1, 2, 3]);
      expect(ecritures(prisma).slice(3)).toStrictEqual([
        { where: { id: "e1" }, data: { ordre: 2 } },
        { where: { id: "e2" }, data: { ordre: 3 } },
        { where: { id: "e3" }, data: { ordre: 1 } },
      ]);
    });

    it("ne touche pas aux étapes qui ne bougent pas", async () => {
      prisma.etape.findMany.mockResolvedValue(trois());

      await service.reorderEtapes("t1", ["e2", "e1", "e3"]);

      expect(ecritures(prisma).every((e) => e.where.id !== "e3")).toBe(true);
    });

    it("n'écrit rien si l'ordre est inchangé", async () => {
      prisma.etape.findMany.mockResolvedValue(trois());

      await service.reorderEtapes("t1", ["e1", "e2", "e3"]);

      expect(prisma.etape.update).not.toHaveBeenCalled();
    });

    it.each([
      ["une étape manque", ["e1", "e2"]],
      ["une étape est inconnue", ["e1", "e2", "zzz"]],
      ["une étape est en trop", ["e1", "e2", "e3", "e4"]],
    ])("refuse la liste quand %s", async (_cas, ids) => {
      prisma.etape.findMany.mockResolvedValue(trois());

      await expect(service.reorderEtapes("t1", ids)).rejects.toThrow("exactement les 3 étape(s)");
      expect(prisma.etape.update).not.toHaveBeenCalled();
    });

    it("refuse un ordre qui rend l'enchaînement incohérent", async () => {
      // Les poules qualifient 4 vers une élimination ; passer l'élimination en premier la prive de qualifiés.
      prisma.etape.findMany.mockResolvedValue([
        poules("e1", 1, 2, 2),
        rangee("e2", 2, { config: { qualification: { parGroupe: 1 } } }),
        rangee("e3", 3),
      ]);

      const erreur: unknown = await service
        .reorderEtapes("t1", ["e2", "e1", "e3"])
        .catch((e: unknown) => e);

      expect(erreur).toBeInstanceOf(BadRequestException);
      expect(prisma.etape.update).not.toHaveBeenCalled();
    });
  });

  describe("deleteEtape", () => {
    it("supprime puis referme le trou, du plus petit au plus grand", async () => {
      prisma.etape.findMany.mockResolvedValue([
        rangee("e1", 1),
        rangee("e2", 2),
        rangee("e3", 3),
        rangee("e4", 4),
      ]);

      await service.deleteEtape("t1", "e2");

      expect(prisma.etape.delete).toHaveBeenCalledWith({ where: { id: "e2" } });
      expect(ecritures(prisma)).toStrictEqual([
        { where: { id: "e3" }, data: { ordre: 2 } },
        { where: { id: "e4" }, data: { ordre: 3 } },
      ]);
    });

    it("ne renumérote rien en supprimant la dernière", async () => {
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1), rangee("e2", 2)]);

      await service.deleteEtape("t1", "e2");

      expect(prisma.etape.update).not.toHaveBeenCalled();
    });

    it("répond 404 pour une étape inconnue, sans rien supprimer", async () => {
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1)]);

      await expect(service.deleteEtape("t1", "nope")).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.etape.delete).not.toHaveBeenCalled();
    });

    it("refuse (409) une fois une étape démarrée", async () => {
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1, { statut: EtapeStatut.COMPLETED })]);

      await expect(service.deleteEtape("t1", "e1")).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.etape.delete).not.toHaveBeenCalled();
    });

    it("permet de supprimer même quand ce qui reste est incohérent : c'est le geste pour réparer", async () => {
      // Après suppression de l'étape 2, l'étape 1 qualifie sans étape suivante : un simple avertissement,
      // mais surtout aucune vérification bloquante n'est faite ici.
      prisma.etape.findMany.mockResolvedValue([poules("e1", 1, 2, 2), rangee("e2", 2)]);

      await expect(service.deleteEtape("t1", "e2")).resolves.toBeUndefined();
    });
  });

  describe("verifier", () => {
    it("répond 404 pour un tournoi inconnu", async () => {
      prisma.tournoi.findUnique.mockResolvedValue(null);

      await expect(service.verifier("nope")).rejects.toBeInstanceOf(NotFoundException);
    });

    it("dit qu'un enchaînement complet est prêt", async () => {
      prisma.etape.findMany.mockResolvedValue([poules("e1", 1, 4, 2), rangee("e2", 2)]);

      await expect(service.verifier("t1")).resolves.toStrictEqual({ pret: true, problemes: [] });
    });

    it("vérifie « qualifiés ≤ participants » quand on donne le nombre de participants", async () => {
      prisma.etape.findMany.mockResolvedValue([
        rangee("e1", 1, {
          nom: "Suisse",
          format: "SWISS",
          config: { qualification: { parGroupe: 8 } },
        }),
        rangee("e2", 2),
      ]);

      const sans = await service.verifier("t1");
      const avec = await service.verifier("t1", 6);

      expect(sans.pret).toBe(true);
      expect(avec.pret).toBe(false);
      expect(avec.problemes.map((p) => p.code)).toStrictEqual([
        "QUALIFIES_SUPERIEURS_AUX_PARTICIPANTS",
      ]);
    });

    it("n'est pas bloquée par le statut du tournoi : on peut vérifier un tournoi lancé", async () => {
      prisma.tournoi.findUnique.mockResolvedValue({ id: "t1", statut: TournoiStatut.LIVE });
      prisma.etape.findMany.mockResolvedValue([rangee("e1", 1)]);

      await expect(service.verifier("t1")).resolves.toMatchObject({ pret: true });
    });
  });
});
