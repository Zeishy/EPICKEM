import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { InscriptionStatut, ModeInscription, ModeParticipant, TournoiStatut } from "@prisma/client";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import type { PrismaService } from "../../common/prisma/index.js";
import type { TournoiService } from "../../tournoi/tournoi.service.js";
import type { AuthUser } from "../../auth/auth.types.js";
import { InscriptionService } from "../inscription.service.js";

const alice: AuthUser = { id: "u-alice", email: "alice@x", pseudo: "alice", role: "UTILISATEUR" };
const admin: AuthUser = { id: "u-admin", email: "admin@x", pseudo: "admin", role: "ADMIN" };

const tournoi = (surcharge: Record<string, unknown> = {}) => ({
  id: "t1",
  statut: TournoiStatut.UPCOMING,
  modeParticipant: ModeParticipant.SOLO,
  modeInscription: ModeInscription.OUVERTE,
  places: null as number | null,
  champsInscription: null as unknown,
  ...surcharge,
});

const inscription = (surcharge: Record<string, unknown> = {}) => ({
  id: "i1",
  tournoiId: "t1",
  joueurId: "j-alice",
  statut: InscriptionStatut.CONFIRMED,
  seed: null,
  inscritAt: new Date("2026-12-28T10:00:00Z"),
  checkInAt: null,
  champsPersonnalises: {},
  joueur: { id: "j-alice", pseudo: "alice", nomAffiche: null },
  ...surcharge,
});

function makePrisma() {
  const prisma = {
    $transaction: vi.fn(),
    $queryRaw: vi.fn().mockResolvedValue([{ id: "t1" }]),
    tournoi: { findUnique: vi.fn() },
    inscription: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
    },
    joueur: { findUnique: vi.fn(), upsert: vi.fn(), create: vi.fn() },
    utilisateur: { findUnique: vi.fn() },
  };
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

const erreursDe = (erreur: unknown): { code: string; field: string }[] =>
  ((erreur as BadRequestException).getResponse() as { errors: { code: string; field: string }[] })
    .errors;

describe("InscriptionService", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let tournoiService: { getTournoiById: ReturnType<typeof vi.fn> };
  let service: InscriptionService;

  /** Le tournoi tel que le lisent la règle de visibilité et la lecture sous verrou. */
  const avecTournoi = (surcharge: Record<string, unknown> = {}) => {
    const t = tournoi(surcharge);
    tournoiService.getTournoiById.mockResolvedValue(t);
    prisma.tournoi.findUnique.mockResolvedValue(t);
    return t;
  };

  beforeEach(() => {
    prisma = makePrisma();
    tournoiService = { getTournoiById: vi.fn() };
    service = new InscriptionService(
      prisma as unknown as PrismaService,
      tournoiService as unknown as TournoiService,
    );
    prisma.joueur.upsert.mockResolvedValue({ id: "j-alice", pseudo: "alice" });
    prisma.inscription.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve(inscription(data)),
    );
    prisma.inscription.update.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve(inscription(data)),
    );
    prisma.inscription.findUnique.mockResolvedValue(null);
    prisma.inscription.findFirst.mockResolvedValue(null);
    prisma.inscription.count.mockResolvedValue(0);
    prisma.inscription.findMany.mockResolvedValue([]);
  });

  // =====================================================================================
  describe("inscrire", () => {
    it("confirme tout de suite un tournoi ouvert et illimité, et crée le joueur du compte", async () => {
      avecTournoi();

      const resultat = await service.inscrire("t1", alice, {});

      expect(resultat.statut).toBe(InscriptionStatut.CONFIRMED);
      expect(prisma.joueur.upsert).toHaveBeenCalledWith({
        where: { utilisateurId: "u-alice" },
        create: { utilisateurId: "u-alice", pseudo: "alice" },
        update: {},
      });
      expect(prisma.inscription.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tournoiId: "t1",
            joueurId: "j-alice",
            statut: InscriptionStatut.CONFIRMED,
          }) as unknown,
        }) as unknown,
      );
    });

    it("verrouille le tournoi avant de compter les places", async () => {
      avecTournoi({ places: 4 });
      const ordre: string[] = [];
      prisma.$queryRaw.mockImplementation(() => {
        ordre.push("verrou");
        return Promise.resolve([{ id: "t1" }]);
      });
      prisma.inscription.count.mockImplementation(() => {
        ordre.push("comptage");
        return Promise.resolve(0);
      });

      await service.inscrire("t1", alice, {});

      expect(ordre).toStrictEqual(["verrou", "comptage"]);
    });

    it("confirme tant qu'il reste une place, puis met en liste d'attente", async () => {
      avecTournoi({ places: 8 });
      prisma.inscription.count.mockResolvedValueOnce(7);
      await expect(service.inscrire("t1", alice, {})).resolves.toMatchObject({
        statut: InscriptionStatut.CONFIRMED,
      });

      prisma.inscription.count.mockResolvedValueOnce(8);
      await expect(service.inscrire("t1", alice, {})).resolves.toMatchObject({
        statut: InscriptionStatut.WAITLISTED,
      });
    });

    it("met en attente de validation en mode VALIDATION, sans consommer de place", async () => {
      avecTournoi({ modeInscription: ModeInscription.VALIDATION, places: 1 });
      prisma.inscription.count.mockResolvedValue(1);

      await expect(service.inscrire("t1", alice, {})).resolves.toMatchObject({
        statut: InscriptionStatut.PENDING,
      });
      expect(prisma.inscription.count).not.toHaveBeenCalled();
    });

    it("refuse en mode ADMIN (403), sans rien écrire", async () => {
      avecTournoi({ modeInscription: ModeInscription.ADMIN });

      await expect(service.inscrire("t1", alice, {})).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.inscription.create).not.toHaveBeenCalled();
      expect(prisma.joueur.upsert).not.toHaveBeenCalled();
    });

    it("refuse un tournoi par équipes : l'inscription passe par une équipe", async () => {
      avecTournoi({ modeParticipant: ModeParticipant.EQUIPE });

      await expect(service.inscrire("t1", alice, {})).rejects.toThrow("par équipes");
    });

    it("refuse avant l'ouverture (DRAFT) et une fois le tournoi lancé ou terminé", async () => {
      avecTournoi({ statut: TournoiStatut.DRAFT });
      await expect(service.inscrire("t1", alice, {})).rejects.toThrow("pas encore ouvertes");

      for (const statut of [TournoiStatut.LIVE, TournoiStatut.COMPLETED, TournoiStatut.ARCHIVED]) {
        avecTournoi({ statut });
        await expect(service.inscrire("t1", alice, {})).rejects.toThrow("closes");
      }
    });

    it("répond 404 quand le tournoi est invisible, sans ouvrir de transaction", async () => {
      tournoiService.getTournoiById.mockResolvedValue(null);

      await expect(service.inscrire("t1", alice, {})).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("transmet l'utilisateur à la règle de visibilité du tournoi", async () => {
      avecTournoi();

      await service.inscrire("t1", alice, {});

      expect(tournoiService.getTournoiById).toHaveBeenCalledWith("t1", alice);
    });

    it.each([InscriptionStatut.PENDING, InscriptionStatut.CONFIRMED, InscriptionStatut.WAITLISTED])(
      "refuse (409) quand on est déjà inscrit en %s",
      async (statut) => {
        avecTournoi();
        prisma.inscription.findUnique.mockResolvedValue(inscription({ statut }));

        await expect(service.inscrire("t1", alice, {})).rejects.toThrow("déjà inscrit");
        expect(prisma.inscription.create).not.toHaveBeenCalled();
      },
    );

    it("n'autorise pas à se réinscrire après un refus de l'admin", async () => {
      avecTournoi();
      prisma.inscription.findUnique.mockResolvedValue(
        inscription({ statut: InscriptionStatut.REJECTED }),
      );

      await expect(service.inscrire("t1", alice, {})).rejects.toThrow("refusée");
    });

    it("rouvre une inscription retirée, qui repart au bout de la file", async () => {
      avecTournoi({ places: 2 });
      prisma.inscription.findUnique.mockResolvedValue(
        inscription({ id: "ancienne", statut: InscriptionStatut.WITHDRAWN }),
      );
      prisma.inscription.count.mockResolvedValue(2);

      const avant = Date.now();
      const resultat = await service.inscrire("t1", alice, {});

      expect(resultat.statut).toBe(InscriptionStatut.WAITLISTED);
      expect(prisma.inscription.create).not.toHaveBeenCalled();
      const appel = prisma.inscription.update.mock.calls[0]?.[0] as {
        where: { id: string };
        data: { inscritAt: Date; checkInAt: null };
      };
      expect(appel.where.id).toBe("ancienne");
      expect(appel.data.inscritAt.getTime()).toBeGreaterThanOrEqual(avant);
      expect(appel.data.checkInAt).toBeNull();
    });

    describe("champs personnalisés", () => {
      const champs = [
        { cle: "pseudo_en_jeu", libelle: "Pseudo en jeu", type: "TEXTE", obligatoire: true },
        { cle: "plateforme", libelle: "Plateforme", type: "LISTE", options: ["PC", "Xbox"] },
      ];

      it("enregistre des réponses valides, normalisées", async () => {
        avecTournoi({ champsInscription: champs });

        await service.inscrire("t1", alice, {
          champs: { pseudo_en_jeu: "  Faker ", plateforme: "PC" },
        });

        expect(prisma.inscription.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              champsPersonnalises: { pseudo_en_jeu: "Faker", plateforme: "PC" },
            }) as unknown,
          }) as unknown,
        );
      });

      it("refuse un champ obligatoire manquant avec une 400 qui nomme le champ", async () => {
        avecTournoi({ champsInscription: champs });

        const erreur: unknown = await service
          .inscrire("t1", alice, { champs: {} })
          .catch((e: unknown) => e);

        expect(erreur).toBeInstanceOf(BadRequestException);
        expect(erreursDe(erreur)).toStrictEqual([
          expect.objectContaining({ field: "champs.pseudo_en_jeu", code: "required" }),
        ]);
        expect(prisma.inscription.create).not.toHaveBeenCalled();
      });

      it("refuse des réponses quand le tournoi ne demande aucun champ", async () => {
        avecTournoi();

        await expect(service.inscrire("t1", alice, { champs: { rang: 3 } })).rejects.toBeInstanceOf(
          BadRequestException,
        );
      });

      it("ne crée pas de joueur quand les champs sont invalides", async () => {
        avecTournoi({ champsInscription: champs });

        await service.inscrire("t1", alice, { champs: {} }).catch(() => undefined);

        expect(prisma.joueur.upsert).not.toHaveBeenCalled();
      });

      it("répond 500 plutôt que de deviner quand la définition stockée est illisible", async () => {
        avecTournoi({ champsInscription: { pas: "une liste" } });

        await expect(service.inscrire("t1", alice, {})).rejects.toThrow("illisibles");
      });
    });

    it("traduit une collision d'unicité (deux requêtes simultanées) en 409", async () => {
      avecTournoi();
      prisma.inscription.create.mockRejectedValue(prismaError("P2002"));

      await expect(service.inscrire("t1", alice, {})).rejects.toThrow("rechargez");
    });
  });

  // =====================================================================================
  describe("seDesinscrire", () => {
    beforeEach(() => {
      prisma.joueur.findUnique.mockResolvedValue({ id: "j-alice" });
    });

    it("retire un participant confirmé et fait entrer le premier de la liste d'attente", async () => {
      avecTournoi({ places: 2 });
      prisma.inscription.findUnique.mockResolvedValue(inscription());
      // Après le retrait : 1 confirmé pour 2 places, donc 1 place libre.
      prisma.inscription.count.mockResolvedValue(1);
      prisma.inscription.findMany.mockResolvedValue([{ id: "suivant" }]);

      await service.seDesinscrire("t1", alice);

      expect(prisma.inscription.update).toHaveBeenCalledWith({
        where: { id: "i1" },
        data: { statut: InscriptionStatut.WITHDRAWN, checkInAt: null },
      });
      expect(prisma.inscription.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ inscritAt: "asc" }, { id: "asc" }],
          take: 1,
        }) as unknown,
      );
      expect(prisma.inscription.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["suivant"] } },
        data: { statut: InscriptionStatut.CONFIRMED },
      });
    });

    it("ne touche pas à la liste d'attente quand c'est quelqu'un d'en attente qui part", async () => {
      avecTournoi({ places: 2 });
      prisma.inscription.findUnique.mockResolvedValue(
        inscription({ statut: InscriptionStatut.WAITLISTED }),
      );

      await service.seDesinscrire("t1", alice);

      expect(prisma.inscription.update).toHaveBeenCalledOnce();
      expect(prisma.inscription.findMany).not.toHaveBeenCalled();
    });

    it("permet de retirer une demande en attente de validation", async () => {
      avecTournoi({ modeInscription: ModeInscription.VALIDATION });
      prisma.inscription.findUnique.mockResolvedValue(
        inscription({ statut: InscriptionStatut.PENDING }),
      );

      await expect(service.seDesinscrire("t1", alice)).resolves.toBeUndefined();
    });

    it.each([InscriptionStatut.WITHDRAWN, InscriptionStatut.REJECTED])(
      "répond 404 quand l'inscription est déjà %s",
      async (statut) => {
        avecTournoi();
        prisma.inscription.findUnique.mockResolvedValue(inscription({ statut }));

        await expect(service.seDesinscrire("t1", alice)).rejects.toBeInstanceOf(NotFoundException);
      },
    );

    it("répond 404 quand le joueur n'a jamais été inscrit nulle part", async () => {
      avecTournoi();
      prisma.joueur.findUnique.mockResolvedValue(null);

      await expect(service.seDesinscrire("t1", alice)).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each([TournoiStatut.LIVE, TournoiStatut.COMPLETED, TournoiStatut.ARCHIVED])(
      "refuse (409) une fois le tournoi %s : l'arbre est déjà généré",
      async (statut) => {
        avecTournoi({ statut });

        await expect(service.seDesinscrire("t1", alice)).rejects.toThrow(
          "contactez l'organisateur",
        );
        expect(prisma.inscription.update).not.toHaveBeenCalled();
      },
    );
  });

  // =====================================================================================
  describe("inscrireParAdmin", () => {
    it("inscrit un compte existant, confirmé d'office", async () => {
      avecTournoi();
      prisma.utilisateur.findUnique.mockResolvedValue({ id: "u-bob", pseudo: "bob" });
      prisma.joueur.upsert.mockResolvedValue({ id: "j-bob", pseudo: "bob" });

      const resultat = await service.inscrireParAdmin("t1", { utilisateurId: "u-bob" });

      expect(resultat.statut).toBe(InscriptionStatut.CONFIRMED);
      expect(prisma.joueur.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { utilisateurId: "u-bob" },
          create: { utilisateurId: "u-bob", pseudo: "bob" },
        }) as unknown,
      );
    });

    it("inscrit un joueur sans compte à partir d'un simple pseudo, pour le présentiel", async () => {
      avecTournoi();
      prisma.joueur.create.mockResolvedValue({ id: "j-neo", pseudo: "Neo" });

      await service.inscrireParAdmin("t1", { pseudo: "Neo" });

      expect(prisma.joueur.create).toHaveBeenCalledWith({ data: { pseudo: "Neo" } });
      expect(prisma.joueur.upsert).not.toHaveBeenCalled();
      expect(prisma.utilisateur.findUnique).not.toHaveBeenCalled();
    });

    it("refuse un pseudo déjà pris dans ce tournoi, sans tenir compte de la casse", async () => {
      avecTournoi();
      prisma.inscription.findFirst.mockResolvedValue({ id: "i-autre" });

      await expect(service.inscrireParAdmin("t1", { pseudo: "neo" })).rejects.toThrow(
        "s'appelle déjà « neo »",
      );
      expect(prisma.joueur.create).not.toHaveBeenCalled();
      expect(prisma.inscription.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            joueur: { pseudo: { equals: "neo", mode: "insensitive" } },
          }) as unknown,
        }) as unknown,
      );
    });

    it("répond 404 pour un compte inconnu", async () => {
      avecTournoi();
      prisma.utilisateur.findUnique.mockResolvedValue(null);

      await expect(
        service.inscrireParAdmin("t1", { utilisateurId: "nope" }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("répond 404 pour un tournoi inconnu", async () => {
      prisma.$queryRaw.mockResolvedValue([]);

      await expect(service.inscrireParAdmin("nope", { pseudo: "Neo" })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it("inscrit même en mode ADMIN, et avant la publication", async () => {
      avecTournoi({ modeInscription: ModeInscription.ADMIN, statut: TournoiStatut.DRAFT });
      prisma.joueur.create.mockResolvedValue({ id: "j-neo", pseudo: "Neo" });

      await expect(service.inscrireParAdmin("t1", { pseudo: "Neo" })).resolves.toMatchObject({
        statut: InscriptionStatut.CONFIRMED,
      });
    });

    it("contourne la validation : confirmé même en mode VALIDATION", async () => {
      avecTournoi({ modeInscription: ModeInscription.VALIDATION });
      prisma.joueur.create.mockResolvedValue({ id: "j-neo", pseudo: "Neo" });

      await expect(service.inscrireParAdmin("t1", { pseudo: "Neo" })).resolves.toMatchObject({
        statut: InscriptionStatut.CONFIRMED,
      });
    });

    it.each([TournoiStatut.LIVE, TournoiStatut.COMPLETED, TournoiStatut.ARCHIVED])(
      "refuse (409) quand le tournoi est %s",
      async (statut) => {
        avecTournoi({ statut });

        await expect(service.inscrireParAdmin("t1", { pseudo: "Neo" })).rejects.toThrow(
          "ne se modifient plus",
        );
      },
    );

    it("refuse un tournoi par équipes", async () => {
      avecTournoi({ modeParticipant: ModeParticipant.EQUIPE });

      await expect(service.inscrireParAdmin("t1", { pseudo: "Neo" })).rejects.toThrow(
        "par équipes",
      );
    });

    it("refuse (409) quand le tournoi est complet, et dit quoi faire", async () => {
      avecTournoi({ places: 8 });
      prisma.inscription.count.mockResolvedValue(8);
      prisma.joueur.create.mockResolvedValue({ id: "j-neo", pseudo: "Neo" });

      await expect(service.inscrireParAdmin("t1", { pseudo: "Neo" })).rejects.toThrow(
        "augmentez le nombre de places",
      );
      expect(prisma.inscription.create).not.toHaveBeenCalled();
    });

    it("refuse un joueur déjà inscrit", async () => {
      avecTournoi();
      prisma.utilisateur.findUnique.mockResolvedValue({ id: "u-bob", pseudo: "bob" });
      prisma.joueur.upsert.mockResolvedValue({ id: "j-bob", pseudo: "bob" });
      prisma.inscription.findUnique.mockResolvedValue(
        inscription({ statut: InscriptionStatut.WAITLISTED }),
      );

      await expect(service.inscrireParAdmin("t1", { utilisateurId: "u-bob" })).rejects.toThrow(
        "déjà inscrit",
      );
    });

    it.each([InscriptionStatut.WITHDRAWN, InscriptionStatut.REJECTED])(
      "réintègre un joueur dont l'inscription était %s",
      async (statut) => {
        avecTournoi();
        prisma.utilisateur.findUnique.mockResolvedValue({ id: "u-bob", pseudo: "bob" });
        prisma.joueur.upsert.mockResolvedValue({ id: "j-bob", pseudo: "bob" });
        prisma.inscription.findUnique.mockResolvedValue(inscription({ id: "ancienne", statut }));

        await service.inscrireParAdmin("t1", { utilisateurId: "u-bob" });

        expect(prisma.inscription.create).not.toHaveBeenCalled();
        expect(prisma.inscription.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: "ancienne" },
            data: expect.objectContaining({ statut: InscriptionStatut.CONFIRMED }) as unknown,
          }) as unknown,
        );
      },
    );

    it("n'exige pas les champs obligatoires, mais vérifie ce qui est donné", async () => {
      avecTournoi({
        champsInscription: [
          { cle: "pseudo_en_jeu", libelle: "Pseudo", type: "TEXTE", obligatoire: true },
          { cle: "rang", libelle: "Rang", type: "NOMBRE", obligatoire: false },
        ],
      });
      prisma.joueur.create.mockResolvedValue({ id: "j-neo", pseudo: "Neo" });

      await expect(
        service.inscrireParAdmin("t1", { pseudo: "Neo", champs: {} }),
      ).resolves.toBeDefined();
      await expect(
        service.inscrireParAdmin("t1", { pseudo: "Neo2", champs: { rang: "premier" } }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  // =====================================================================================
  describe("decider", () => {
    beforeEach(() => {
      avecTournoi({ places: 2 });
    });

    it("accepte une demande en attente : confirmée s'il reste une place", async () => {
      prisma.inscription.findFirst.mockResolvedValue(
        inscription({ statut: InscriptionStatut.PENDING }),
      );
      prisma.inscription.count.mockResolvedValue(1);

      const resultat = await service.decider("t1", "i1", "CONFIRMED");

      expect(resultat.statut).toBe(InscriptionStatut.CONFIRMED);
    });

    it("accepte une demande en attente : liste d'attente si le tournoi est complet", async () => {
      prisma.inscription.findFirst.mockResolvedValue(
        inscription({ statut: InscriptionStatut.PENDING }),
      );
      prisma.inscription.count.mockResolvedValue(2);

      const resultat = await service.decider("t1", "i1", "CONFIRMED");

      expect(resultat.statut).toBe(InscriptionStatut.WAITLISTED);
    });

    it("refuse une demande sans toucher aux places", async () => {
      prisma.inscription.findFirst.mockResolvedValue(
        inscription({ statut: InscriptionStatut.PENDING }),
      );

      const resultat = await service.decider("t1", "i1", "REJECTED");

      expect(resultat.statut).toBe(InscriptionStatut.REJECTED);
      expect(prisma.inscription.findMany).not.toHaveBeenCalled();
    });

    it("retire un participant confirmé et fait entrer le suivant de la liste d'attente", async () => {
      prisma.inscription.findFirst.mockResolvedValue(inscription());
      prisma.inscription.count.mockResolvedValue(1);
      prisma.inscription.findMany.mockResolvedValue([{ id: "suivant" }]);

      await service.decider("t1", "i1", "REJECTED");

      expect(prisma.inscription.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["suivant"] } },
        data: { statut: InscriptionStatut.CONFIRMED },
      });
    });

    it("n'accepte pas à la main quelqu'un de la liste d'attente : la promotion est automatique", async () => {
      prisma.inscription.findFirst.mockResolvedValue(
        inscription({ statut: InscriptionStatut.WAITLISTED }),
      );

      await expect(service.decider("t1", "i1", "CONFIRMED")).rejects.toThrow(
        "en liste d'attente ne peut pas être acceptée",
      );
    });

    it.each([InscriptionStatut.CONFIRMED, InscriptionStatut.REJECTED, InscriptionStatut.WITHDRAWN])(
      "n'accepte pas une inscription %s",
      async (statut) => {
        prisma.inscription.findFirst.mockResolvedValue(inscription({ statut }));

        await expect(service.decider("t1", "i1", "CONFIRMED")).rejects.toBeInstanceOf(
          ConflictException,
        );
      },
    );

    it.each([InscriptionStatut.REJECTED, InscriptionStatut.WITHDRAWN])(
      "ne refuse pas une inscription déjà %s",
      async (statut) => {
        prisma.inscription.findFirst.mockResolvedValue(inscription({ statut }));

        await expect(service.decider("t1", "i1", "REJECTED")).rejects.toBeInstanceOf(
          ConflictException,
        );
      },
    );

    it("répond 404 pour une inscription d'un autre tournoi", async () => {
      prisma.inscription.findFirst.mockResolvedValue(null);

      await expect(service.decider("t1", "autre", "REJECTED")).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.inscription.findFirst).toHaveBeenCalledWith({
        where: { id: "autre", tournoiId: "t1" },
      });
    });

    it.each([TournoiStatut.LIVE, TournoiStatut.COMPLETED, TournoiStatut.ARCHIVED])(
      "refuse (409) quand le tournoi est %s",
      async (statut) => {
        avecTournoi({ statut });

        await expect(service.decider("t1", "i1", "REJECTED")).rejects.toThrow(
          "ne se modifient plus",
        );
      },
    );
  });

  // =====================================================================================
  describe("listInscriptions", () => {
    const query = { take: 50 };

    it("ne montre à un visiteur que les participants confirmés, sans les réponses personnalisées", async () => {
      avecTournoi();
      prisma.inscription.findMany.mockResolvedValue([
        inscription({ champsPersonnalises: { rang: 12 } }),
      ]);

      const liste = await service.listInscriptions("t1", query);

      expect(prisma.inscription.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tournoiId: "t1", statut: InscriptionStatut.CONFIRMED },
        }) as unknown,
      );
      expect(liste[0]).not.toHaveProperty("champsPersonnalises");
      expect(liste[0]).not.toHaveProperty("checkInAt");
      expect(liste[0]).toMatchObject({ id: "i1", joueur: { pseudo: "alice" } });
    });

    it("renvoie une liste vide à un visiteur qui filtre sur un statut qu'il ne peut pas voir", async () => {
      avecTournoi();

      await expect(
        service.listInscriptions("t1", { take: 50, statut: InscriptionStatut.WAITLISTED }),
      ).resolves.toStrictEqual([]);
      expect(prisma.inscription.findMany).not.toHaveBeenCalled();
    });

    it("montre tout à l'admin, réponses comprises, et le laisse filtrer", async () => {
      avecTournoi();
      prisma.inscription.findMany.mockResolvedValue([
        inscription({ statut: InscriptionStatut.WAITLISTED, champsPersonnalises: { rang: 12 } }),
      ]);

      const liste = await service.listInscriptions(
        "t1",
        { take: 50, statut: InscriptionStatut.WAITLISTED },
        admin,
      );

      expect(prisma.inscription.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tournoiId: "t1", statut: InscriptionStatut.WAITLISTED },
        }) as unknown,
      );
      expect(liste[0]).toHaveProperty("champsPersonnalises");
    });

    it("l'admin sans filtre voit tous les statuts", async () => {
      avecTournoi();

      await service.listInscriptions("t1", query, admin);

      expect(prisma.inscription.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tournoiId: "t1" } }) as unknown,
      );
    });

    it("trie par ordre d'arrivée, puis par identifiant", async () => {
      avecTournoi();

      await service.listInscriptions("t1", query);

      expect(prisma.inscription.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ inscritAt: "asc" }, { id: "asc" }],
        }) as unknown,
      );
    });

    it("répond 404 pour un tournoi invisible", async () => {
      tournoiService.getTournoiById.mockResolvedValue(null);

      await expect(service.listInscriptions("t1", query)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  // =====================================================================================
  describe("getMonInscription", () => {
    beforeEach(() => {
      avecTournoi();
      prisma.joueur.findUnique.mockResolvedValue({ id: "j-alice" });
    });

    it("renvoie mon inscription, sans rang quand je ne suis pas en liste d'attente", async () => {
      prisma.inscription.findUnique.mockResolvedValue(inscription());

      await expect(service.getMonInscription("t1", alice)).resolves.toMatchObject({
        statut: InscriptionStatut.CONFIRMED,
        positionListeAttente: null,
      });
    });

    it("donne mon rang dans la liste d'attente : ceux qui me précèdent, plus un", async () => {
      const mienne = inscription({ statut: InscriptionStatut.WAITLISTED });
      prisma.inscription.findUnique.mockResolvedValue(mienne);
      prisma.inscription.count.mockResolvedValue(2);

      await expect(service.getMonInscription("t1", alice)).resolves.toMatchObject({
        positionListeAttente: 3,
      });
      expect(prisma.inscription.count).toHaveBeenCalledWith({
        where: {
          tournoiId: "t1",
          statut: InscriptionStatut.WAITLISTED,
          OR: [
            { inscritAt: { lt: mienne.inscritAt } },
            { inscritAt: mienne.inscritAt, id: { lt: "i1" } },
          ],
        },
      });
    });

    it("répond 404 quand je ne suis pas inscrit, ou plus", async () => {
      prisma.inscription.findUnique.mockResolvedValueOnce(null);
      await expect(service.getMonInscription("t1", alice)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      prisma.inscription.findUnique.mockResolvedValueOnce(
        inscription({ statut: InscriptionStatut.WITHDRAWN }),
      );
      await expect(service.getMonInscription("t1", alice)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it("répond 404 quand je n'ai jamais eu de joueur", async () => {
      prisma.joueur.findUnique.mockResolvedValue(null);

      await expect(service.getMonInscription("t1", alice)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
