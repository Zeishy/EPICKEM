import { describe, expect, it, vi, beforeEach } from "vitest";
import { Prisma, ModeInscription, TournoiStatut } from "@prisma/client";
import type { PrismaService } from "../../common/prisma/index.js";
import { TournoiService } from "../tournoi.service.js";
import { CreateTournoiInputSchema, UpdateTournoiInputSchema } from "../tournoi.schemas.js";

/**
 * Les réglages d'inscription d'un tournoi (#30) : mode, nombre de places, champs demandés.
 * Ce fichier ne couvre que ces trois réglages ; le reste du module a ses propres tests.
 */

const base = {
  jeuId: "cljq4z5k80000qz088z4z4z4z",
  nom: "Coupe",
  slug: "coupe",
  lieu: "EN_LIGNE",
  visibilite: "PUBLIQUE",
  modeParticipant: "SOLO",
  modePronostic: "MATCH",
};

describe("schémas : réglages d'inscription", () => {
  it("les trois réglages sont facultatifs à la création", () => {
    const resultat = CreateTournoiInputSchema.parse(base);

    expect(resultat.modeInscription).toBeUndefined();
    expect(resultat.places).toBeUndefined();
    expect(resultat.champsInscription).toBeUndefined();
  });

  it.each(["OUVERTE", "VALIDATION", "ADMIN"])("accepte le mode %s", (modeInscription) => {
    expect(CreateTournoiInputSchema.safeParse({ ...base, modeInscription }).success).toBe(true);
  });

  it("refuse un mode d'inscription inconnu", () => {
    expect(
      CreateTournoiInputSchema.safeParse({ ...base, modeInscription: "SUR_INVITATION" }).success,
    ).toBe(false);
  });

  it.each([0, -3, 1.5, 100001])("refuse %s places", (places) => {
    expect(CreateTournoiInputSchema.safeParse({ ...base, places }).success).toBe(false);
  });

  it("accepte des places illimitées : absentes ou null", () => {
    expect(CreateTournoiInputSchema.safeParse({ ...base, places: null }).success).toBe(true);
    expect(UpdateTournoiInputSchema.safeParse({ places: null }).success).toBe(true);
  });

  it("valide les champs demandés avec les règles des champs d'inscription", () => {
    const champs = [{ cle: "plateforme", libelle: "Plateforme", type: "LISTE" }];

    // Une liste sans choix est refusée dès la création du tournoi, pas à la première inscription.
    expect(CreateTournoiInputSchema.safeParse({ ...base, champsInscription: champs }).success).toBe(
      false,
    );
    expect(
      CreateTournoiInputSchema.safeParse({
        ...base,
        champsInscription: [{ ...champs[0], options: ["PC", "Xbox"] }],
      }).success,
    ).toBe(true);
  });

  it("permet d'effacer les champs demandés avec null", () => {
    expect(UpdateTournoiInputSchema.safeParse({ champsInscription: null }).success).toBe(true);
  });
});

describe("TournoiService : réglages d'inscription", () => {
  let prisma: {
    tournoi: {
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
    $queryRaw: ReturnType<typeof vi.fn>;
    inscription: {
      count: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
  };
  let service: TournoiService;

  const existant = {
    id: "t1",
    nom: "Coupe",
    slug: "coupe",
    statut: TournoiStatut.UPCOMING,
    modeParticipant: "SOLO",
    modeInscription: ModeInscription.OUVERTE,
    places: 8 as number | null,
    champsInscription: null,
    tailleEquipeMin: null,
    tailleEquipeMax: null,
    commenceAt: null,
    termineAt: null,
  };

  beforeEach(() => {
    prisma = {
      tournoi: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
      $transaction: vi.fn(),
      $queryRaw: vi.fn().mockResolvedValue([{ id: "t1" }]),
      inscription: { count: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    };
    prisma.$transaction.mockImplementation((travail: (tx: unknown) => unknown) => travail(prisma));
    prisma.tournoi.findUnique.mockResolvedValue(existant);
    service = new TournoiService(prisma as unknown as PrismaService);
  });

  const donneesEcrites = (appel: "create" | "update") =>
    (prisma.tournoi[appel].mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;

  describe("createTournoi", () => {
    it("ne fixe pas le mode quand il est absent : le défaut de la base s'applique", async () => {
      prisma.tournoi.create.mockResolvedValue(existant);

      await service.createTournoi(CreateTournoiInputSchema.parse(base), "admin");

      const data = donneesEcrites("create");
      expect(data).not.toHaveProperty("modeInscription");
      expect(data).not.toHaveProperty("champsInscription");
      expect(data.places).toBeNull();
    });

    it("enregistre le mode, les places et les champs demandés", async () => {
      prisma.tournoi.create.mockResolvedValue(existant);
      const champs = [{ cle: "rang", libelle: "Rang", type: "NOMBRE", obligatoire: true }];

      await service.createTournoi(
        CreateTournoiInputSchema.parse({
          ...base,
          modeInscription: "VALIDATION",
          places: 16,
          champsInscription: champs,
        }),
        "admin",
      );

      expect(donneesEcrites("create")).toMatchObject({
        modeInscription: "VALIDATION",
        places: 16,
        champsInscription: champs,
      });
    });
  });

  describe("updateTournoi", () => {
    it("ne touche pas aux réglages d'inscription qui ne sont pas fournis", async () => {
      prisma.tournoi.update.mockResolvedValue(existant);

      await service.updateTournoi("t1", UpdateTournoiInputSchema.parse({ nom: "Autre" }), "admin");

      const data = donneesEcrites("update");
      expect(data).not.toHaveProperty("places");
      expect(data).not.toHaveProperty("modeInscription");
      expect(data).not.toHaveProperty("champsInscription");
    });

    it("efface les champs demandés avec DbNull : un null JavaScript écrirait la valeur JSON null", async () => {
      prisma.tournoi.update.mockResolvedValue(existant);

      await service.updateTournoi(
        "t1",
        UpdateTournoiInputSchema.parse({ champsInscription: null }),
        "admin",
      );

      expect(donneesEcrites("update").champsInscription).toBe(Prisma.DbNull);
    });

    it("passe à illimité avec places: null", async () => {
      prisma.tournoi.update.mockResolvedValue({ ...existant, places: null });
      // Passer à illimité est un changement de places : la promotion a lieu, sur une file vide ici.
      prisma.inscription.count.mockResolvedValue(0);
      prisma.inscription.findMany.mockResolvedValue([]);

      await service.updateTournoi("t1", UpdateTournoiInputSchema.parse({ places: null }), "admin");

      expect(donneesEcrites("update").places).toBeNull();
    });

    describe("promotion de la liste d'attente", () => {
      it("promeut ceux que la hausse fait entrer", async () => {
        prisma.tournoi.update.mockResolvedValue({ ...existant, places: 10 });
        prisma.tournoi.findUnique
          .mockResolvedValueOnce(existant)
          .mockResolvedValue({ ...existant, places: 10 });
        prisma.inscription.count.mockResolvedValue(8);
        prisma.inscription.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }]);

        await service.updateTournoi("t1", UpdateTournoiInputSchema.parse({ places: 10 }), "admin");

        // 10 places, 8 confirmés : deux places libres, les deux premiers de la file entrent.
        expect(prisma.inscription.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            orderBy: [{ inscritAt: "asc" }, { id: "asc" }],
            take: 2,
          }) as unknown,
        );
        expect(prisma.inscription.updateMany).toHaveBeenCalledWith({
          where: { id: { in: ["a", "b"] } },
          data: { statut: "CONFIRMED" },
        });
      });

      it("promeut toute la file quand le tournoi devient illimité", async () => {
        prisma.tournoi.update.mockResolvedValue({ ...existant, places: null });
        prisma.tournoi.findUnique
          .mockResolvedValueOnce(existant)
          .mockResolvedValue({ ...existant, places: null });
        prisma.inscription.count.mockResolvedValue(8);
        prisma.inscription.findMany.mockResolvedValue([{ id: "a" }]);

        await service.updateTournoi(
          "t1",
          UpdateTournoiInputSchema.parse({ places: null }),
          "admin",
        );

        expect(prisma.inscription.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ take: undefined }) as unknown,
        );
      });

      it("verrouille le tournoi avant de promouvoir", async () => {
        prisma.tournoi.update.mockResolvedValue({ ...existant, places: 10 });
        prisma.tournoi.findUnique
          .mockResolvedValueOnce(existant)
          .mockResolvedValue({ ...existant, places: 10 });
        prisma.inscription.count.mockResolvedValue(10);

        await service.updateTournoi("t1", UpdateTournoiInputSchema.parse({ places: 10 }), "admin");

        expect(prisma.$queryRaw).toHaveBeenCalledOnce();
      });

      it("n'évince personne quand on baisse les places", async () => {
        prisma.tournoi.update.mockResolvedValue({ ...existant, places: 4 });
        prisma.tournoi.findUnique
          .mockResolvedValueOnce(existant)
          .mockResolvedValue({ ...existant, places: 4 });
        prisma.inscription.count.mockResolvedValue(8);

        await service.updateTournoi("t1", UpdateTournoiInputSchema.parse({ places: 4 }), "admin");

        expect(prisma.inscription.updateMany).not.toHaveBeenCalled();
        expect(prisma.inscription.findMany).not.toHaveBeenCalled();
      });

      it("ne promeut rien quand le nombre de places ne change pas", async () => {
        prisma.tournoi.update.mockResolvedValue(existant);

        await service.updateTournoi("t1", UpdateTournoiInputSchema.parse({ places: 8 }), "admin");

        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it("ne promeut rien quand la modification ne parle pas des places", async () => {
        prisma.tournoi.update.mockResolvedValue({ ...existant, nom: "Autre" });

        await service.updateTournoi(
          "t1",
          UpdateTournoiInputSchema.parse({ nom: "Autre" }),
          "admin",
        );

        expect(prisma.$transaction).not.toHaveBeenCalled();
      });
    });
  });
});
