/* eslint-disable @typescript-eslint/no-unsafe-assignment -- expect.objectContaining() est typé `any` par vitest */
import { Test, TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, afterAll, vi, beforeEach } from "vitest";
import { TournoiService } from "../tournoi.service.js";
import { PrismaService } from "../../common/prisma/index.js";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from "@nestjs/common";
import type { CreateTournoiInput, UpdateTournoiInput } from "../tournoi.schemas.js";
import type { AuthUser } from "../../auth/auth.types.js";
import {
  TournoiLieu,
  TournoiVisibilite,
  ModeParticipant,
  ModePronostic,
  TournoiStatut,
} from "@prisma/client";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";

/** Les seules méthodes Prisma que le service touche, bouchonnées. */
interface PrismaMock {
  tournoi: {
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
  };
  jeu: { findUnique: ReturnType<typeof vi.fn> };
}

describe("TournoiService", () => {
  let moduleRef: TestingModule;
  let tournoiService: TournoiService;
  let prismaService: PrismaMock;

  const mockAdmin: AuthUser = {
    id: "admin-id",
    email: "admin@example.com",
    pseudo: "AdminUser",
    role: "ADMIN",
  };

  const mockUser: AuthUser = {
    id: "user-id",
    email: "user@example.com",
    pseudo: "RegularUser",
    role: "UTILISATEUR",
  };

  const mockTournoi = {
    id: "tournament-id",
    jeuId: "game-id",
    nom: "EVO 2024",
    slug: "evo-2024",
    lieu: TournoiLieu.EN_LIGNE,
    visibilite: TournoiVisibilite.PUBLIQUE,
    description: "A major tournament",
    reglement: "Tournament rules",
    modeParticipant: ModeParticipant.SOLO,
    modePronostic: ModePronostic.MATCH,
    tailleEquipeMin: null,
    tailleEquipeMax: null,
    commenceAt: new Date("2024-12-25"),
    termineAt: new Date("2024-12-26"),
    statut: TournoiStatut.DRAFT,
    sourceId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      providers: [
        TournoiService,
        {
          provide: PrismaService,
          useValue: {
            tournoi: {
              create: vi.fn(),
              update: vi.fn(),
              findUnique: vi.fn(),
              findMany: vi.fn(),
            },
            jeu: {
              findUnique: vi.fn(),
            },
          },
        },
      ],
    }).compile();

    tournoiService = moduleRef.get<TournoiService>(TournoiService);
    prismaService = moduleRef.get<PrismaService>(PrismaService) as unknown as PrismaMock;
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("createTournoi", () => {
    it("should create a tournament with valid input", async () => {
      const input: CreateTournoiInput = {
        jeuId: "game-id",
        nom: "New Tournament",
        slug: "new-tournament",
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        description: "A new tournament",
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      vi.mocked(prismaService.tournoi.create).mockResolvedValue({
        ...mockTournoi,
        nom: input.nom,
        slug: input.slug,
      });

      const result = await tournoiService.createTournoi(input, mockAdmin.id);

      expect(result).toBeDefined();
      expect(result.nom).toBe("New Tournament");
      expect(result.statut).toBe(TournoiStatut.DRAFT);
      expect(prismaService.tournoi.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          nom: "New Tournament",
          slug: "new-tournament",
          statut: TournoiStatut.DRAFT,
        }),
      });
    });

    it("should throw ConflictException on duplicate slug", async () => {
      const input: CreateTournoiInput = {
        jeuId: "game-id",
        nom: "Tournament",
        slug: "duplicate-slug",
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      // Create a PrismaClientKnownRequestError for P2002 (unique constraint)
      const prismaError = Object.create(PrismaClientKnownRequestError.prototype) as {
        message: string;
        code: string;
        meta?: { target?: string[] };
      };
      prismaError.message = "Unique constraint failed on the fields: (`slug`)";
      prismaError.code = "P2002";
      prismaError.meta = { target: ["slug"] };

      vi.mocked(prismaService.tournoi.create).mockRejectedValue(prismaError);

      await expect(tournoiService.createTournoi(input, mockAdmin.id)).rejects.toThrow(
        ConflictException,
      );
    });

    it("should throw NotFoundException when game does not exist", async () => {
      const input: CreateTournoiInput = {
        jeuId: "invalid-game-id",
        nom: "Tournament",
        slug: "tournament",
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      // Create a PrismaClientKnownRequestError for P2003 (foreign key)
      const prismaError = Object.create(PrismaClientKnownRequestError.prototype) as {
        message: string;
        code: string;
        meta?: { target?: string[] };
      };
      prismaError.message = "Foreign key constraint failed on the field: `jeuId`";
      prismaError.code = "P2003";

      vi.mocked(prismaService.tournoi.create).mockRejectedValue(prismaError);

      await expect(tournoiService.createTournoi(input, mockAdmin.id)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("updateTournoi", () => {
    it("should update a tournament in DRAFT status", async () => {
      const input: UpdateTournoiInput = {
        nom: "Updated Tournament",
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(mockTournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...mockTournoi,
        nom: "Updated Tournament",
      });

      const result = await tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id);

      expect(result.nom).toBe("Updated Tournament");
      expect(prismaService.tournoi.update).toHaveBeenCalled();
    });

    it("should throw NotFoundException when tournament does not exist", async () => {
      const input: UpdateTournoiInput = { nom: "Updated" };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(null);

      await expect(
        tournoiService.updateTournoi("non-existent-id", input, mockAdmin.id),
      ).rejects.toThrow(NotFoundException);
    });

    it("should throw ForbiddenException when tournament is LIVE", async () => {
      const input: UpdateTournoiInput = { nom: "Updated" };
      const liveTournoi = { ...mockTournoi, statut: TournoiStatut.LIVE };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(liveTournoi);

      await expect(
        tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe("getTournoiById", () => {
    it("should return a public tournament for any user", async () => {
      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(mockTournoi);

      const result = await tournoiService.getTournoiById(mockTournoi.id, mockUser);

      expect(result).toEqual(mockTournoi);
    });

    it("should return null when tournament does not exist", async () => {
      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(null);

      const result = await tournoiService.getTournoiById("non-existent-id");

      expect(result).toBeNull();
    });

    it("should return null for private tournament to non-admin user", async () => {
      const privateTournoi = { ...mockTournoi, visibilite: TournoiVisibilite.INVITATION };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(privateTournoi);

      const result = await tournoiService.getTournoiById(mockTournoi.id, mockUser);

      expect(result).toBeNull();
    });

    it("should return private tournament for admin user", async () => {
      const privateTournoi = { ...mockTournoi, visibilite: TournoiVisibilite.INVITATION };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(privateTournoi);

      const result = await tournoiService.getTournoiById(mockTournoi.id, mockAdmin);

      expect(result).toEqual(privateTournoi);
    });
  });

  describe("listTournois", () => {
    it("should list only public tournaments for non-admin users", async () => {
      const tournaments = [mockTournoi];

      vi.mocked(prismaService.tournoi.findMany).mockResolvedValue(tournaments);

      const result = await tournoiService.listTournois(undefined, mockUser);

      expect(result).toEqual(tournaments);
      expect(prismaService.tournoi.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            visibilite: TournoiVisibilite.PUBLIQUE,
          }),
        }),
      );
    });

    it("should list all tournaments for admin users", async () => {
      const tournaments = [mockTournoi];

      vi.mocked(prismaService.tournoi.findMany).mockResolvedValue(tournaments);

      const result = await tournoiService.listTournois(undefined, mockAdmin);

      expect(result).toEqual(tournaments);
      expect(prismaService.tournoi.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.not.objectContaining({
            visibilite: TournoiVisibilite.PUBLIQUE,
          }),
        }),
      );
    });

    it("renvoie une liste vide à un non-admin qui filtre sur INVITATION", async () => {
      // Plutôt que d'écraser son filtre en silence et de lui renvoyer les tournois publics,
      // ce qui passerait pour un bug d'affichage côté front.
      const result = await tournoiService.listTournois(
        { take: 20, visibilite: TournoiVisibilite.INVITATION },
        mockUser,
      );

      expect(result).toEqual([]);
      expect(prismaService.tournoi.findMany).not.toHaveBeenCalled();
    });

    it("laisse un admin filtrer sur INVITATION", async () => {
      vi.mocked(prismaService.tournoi.findMany).mockResolvedValue([mockTournoi]);

      await tournoiService.listTournois(
        { take: 20, visibilite: TournoiVisibilite.INVITATION },
        mockAdmin,
      );

      expect(prismaService.tournoi.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ visibilite: TournoiVisibilite.INVITATION }),
        }),
      );
    });

    it("should apply pagination options", async () => {
      const tournaments = [mockTournoi];

      vi.mocked(prismaService.tournoi.findMany).mockResolvedValue(tournaments);

      await tournoiService.listTournois({ skip: 0, take: 10 }, mockUser);

      expect(prismaService.tournoi.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 0,
          take: 10,
        }),
      );
    });
  });

  describe("updateTournoi - Invariant validation", () => {
    it("should reject PATCH with EQUIPE mode but missing team sizes", async () => {
      const soloTournoi = { ...mockTournoi, modeParticipant: ModeParticipant.SOLO };
      const input: UpdateTournoiInput = {
        modeParticipant: ModeParticipant.EQUIPE,
        // No tailleEquipeMin/Max provided
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(soloTournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...soloTournoi,
        modeParticipant: ModeParticipant.EQUIPE,
        tailleEquipeMin: null,
        tailleEquipeMax: null,
      });

      await expect(
        tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id),
      ).rejects.toThrow(BadRequestException);

      // ✅ CRITICAL: update should NOT be called when validation fails
      expect(prismaService.tournoi.update).not.toHaveBeenCalled();
    });

    it("should reject PATCH with tailleEquipeMin > tailleEquipeMax", async () => {
      const equipesTournoi = {
        ...mockTournoi,
        modeParticipant: ModeParticipant.EQUIPE,
        tailleEquipeMin: 2,
        tailleEquipeMax: 4,
      };
      const input: UpdateTournoiInput = {
        tailleEquipeMin: 10,
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(equipesTournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...equipesTournoi,
        tailleEquipeMin: 10,
      });

      await expect(
        tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id),
      ).rejects.toThrow(BadRequestException);

      // ✅ CRITICAL: update should NOT be called when validation fails
      expect(prismaService.tournoi.update).not.toHaveBeenCalled();
    });

    it("should reject PATCH with commenceAt >= termineAt", async () => {
      const input: UpdateTournoiInput = {
        commenceAt: new Date("2024-12-31"),
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(mockTournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...mockTournoi,
        commenceAt: new Date("2024-12-31"),
        termineAt: new Date("2024-12-26"), // Earlier than commenceAt
      });

      await expect(
        tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id),
      ).rejects.toThrow(BadRequestException);

      // ✅ CRITICAL: update should NOT be called when validation fails
      expect(prismaService.tournoi.update).not.toHaveBeenCalled();
    });

    it("should allow valid PATCH with partial EQUIPE team sizes if existing state is valid", async () => {
      const validEquipesTournoi = {
        ...mockTournoi,
        modeParticipant: ModeParticipant.EQUIPE,
        tailleEquipeMin: 2,
        tailleEquipeMax: 4,
      };
      const input: UpdateTournoiInput = {
        nom: "Updated Name",
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(validEquipesTournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...validEquipesTournoi,
        nom: "Updated Name",
      });

      const result = await tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id);

      expect(result.nom).toBe("Updated Name");
      expect(prismaService.tournoi.update).toHaveBeenCalled();
    });

    it("accepte un PATCH qui repasse en EQUIPE quand les tailles sont déjà en base", async () => {
      // Le pendant du cas ci-dessus : l'état fusionné est valide, donc le service doit écrire.
      // Ce patch était refusé en 400 par le schéma Zod tant que validateTournoiCrossFields
      // était posé sur UpdateTournoiInputSchema, sans que le service soit même appelé.
      const tournoiEquipe = {
        ...mockTournoi,
        modeParticipant: ModeParticipant.SOLO,
        tailleEquipeMin: 2,
        tailleEquipeMax: 4,
      };
      const input: UpdateTournoiInput = { modeParticipant: ModeParticipant.EQUIPE };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(tournoiEquipe);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...tournoiEquipe,
        modeParticipant: ModeParticipant.EQUIPE,
      });

      const result = await tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id);

      expect(result.modeParticipant).toBe(ModeParticipant.EQUIPE);
      expect(prismaService.tournoi.update).toHaveBeenCalled();
    });

    it("should reject PATCH that sets termineAt before commenceAt", async () => {
      const input: UpdateTournoiInput = {
        termineAt: new Date("2024-12-20"), // Before commenceAt (2024-12-25)
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(mockTournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...mockTournoi,
        termineAt: new Date("2024-12-20"),
      });

      await expect(
        tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id),
      ).rejects.toThrow(BadRequestException);

      // ✅ CRITICAL: update should NOT be called when validation fails
      expect(prismaService.tournoi.update).not.toHaveBeenCalled();
    });

    it("should reject PATCH that removes tailleEquipeMin when in EQUIPE mode", async () => {
      const equipesTournoi = {
        ...mockTournoi,
        modeParticipant: ModeParticipant.EQUIPE,
        tailleEquipeMin: 2,
        tailleEquipeMax: 4,
      };
      const input: UpdateTournoiInput = {
        tailleEquipeMin: null,
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(equipesTournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...equipesTournoi,
        tailleEquipeMin: null,
      });

      await expect(
        tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id),
      ).rejects.toThrow(BadRequestException);

      // ✅ CRITICAL: update should NOT be called when validation fails
      expect(prismaService.tournoi.update).not.toHaveBeenCalled();
    });

    it("should allow PATCH that sets description and reglement to null", async () => {
      const input: UpdateTournoiInput = {
        description: null,
        reglement: null,
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(mockTournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...mockTournoi,
        description: null,
        reglement: null,
      });

      const result = await tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id);

      expect(result.description).toBeNull();
      expect(result.reglement).toBeNull();
      expect(prismaService.tournoi.update).toHaveBeenCalled();
    });

    it("should allow PATCH with both commenceAt and termineAt if dates are valid", async () => {
      const input: UpdateTournoiInput = {
        commenceAt: new Date("2024-12-25"),
        termineAt: new Date("2024-12-27"),
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(mockTournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...mockTournoi,
        commenceAt: new Date("2024-12-25"),
        termineAt: new Date("2024-12-27"),
      });

      const result = await tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id);

      expect(result.commenceAt).toEqual(new Date("2024-12-25"));
      expect(result.termineAt).toEqual(new Date("2024-12-27"));
      expect(prismaService.tournoi.update).toHaveBeenCalled();
    });

    it("should accept PATCH that sets commenceAt to null", async () => {
      const tournoi = {
        ...mockTournoi,
        commenceAt: new Date("2024-12-25"),
        termineAt: new Date("2024-12-26"),
      };
      const input: UpdateTournoiInput = {
        commenceAt: null,
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(tournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...tournoi,
        commenceAt: null,
      });

      const result = await tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id);

      expect(result.commenceAt).toBeNull();
      expect(prismaService.tournoi.update).toHaveBeenCalled();
    });

    it("should accept PATCH that sets termineAt to null", async () => {
      const tournoi = {
        ...mockTournoi,
        commenceAt: new Date("2024-12-25"),
        termineAt: new Date("2024-12-26"),
      };
      const input: UpdateTournoiInput = {
        termineAt: null,
      };

      vi.mocked(prismaService.tournoi.findUnique).mockResolvedValue(tournoi);
      vi.mocked(prismaService.tournoi.update).mockResolvedValue({
        ...tournoi,
        termineAt: null,
      });

      const result = await tournoiService.updateTournoi(mockTournoi.id, input, mockAdmin.id);

      expect(result.termineAt).toBeNull();
      expect(prismaService.tournoi.update).toHaveBeenCalled();
    });
  });
});
