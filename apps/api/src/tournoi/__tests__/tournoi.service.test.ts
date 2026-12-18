import { Test, TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { TournoiService } from "../tournoi.service.js";
import { PrismaService } from "../../common/prisma/index.js";
import { ConflictException, NotFoundException, ForbiddenException } from "@nestjs/common";
import type { CreateTournoiInput, UpdateTournoiInput } from "../tournoi.schemas.js";
import {
  TournoiLieu,
  TournoiVisibilite,
  ModeParticipant,
  ModePronostic,
  TournoiStatut,
} from "@prisma/client";

const hasDatabase = !!process.env.DATABASE_URL;

describe.skipIf(!hasDatabase)("TournoiService - Functional Tests (requires DATABASE_URL)", () => {
  let moduleRef: TestingModule;
  let tournoiService: TournoiService;
  let prismaService: PrismaService;
  let testGameId: string;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      providers: [TournoiService, PrismaService],
    }).compile();

    tournoiService = moduleRef.get<TournoiService>(TournoiService);
    prismaService = moduleRef.get<PrismaService>(PrismaService);

    // Create a test game for the tournament tests
    const testGame = await prismaService.jeu.create({
      data: {
        slug: `test-game-${Date.now()}`,
        nom: "Test Game",
      },
    });
    testGameId = testGame.id;
  });

  afterAll(async () => {
    if (!moduleRef) return;

    // Clean up test data
    if (testGameId) {
      await prismaService.jeu.delete({ where: { id: testGameId } }).catch(() => {});
    }
    await moduleRef.close();
  });

  describe("createTournoi", () => {
    it("should create a tournament with valid input", async () => {
      const input: CreateTournoiInput = {
        jeuId: testGameId,
        nom: "New Tournament",
        slug: `new-tournament-${Date.now()}`,
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        description: "A new tournament",
        reglement: "Rules",
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      const result = await tournoiService.createTournoi(input);

      expect(result).toBeDefined();
      expect(result.id).toBeDefined();
      expect(result.nom).toBe("New Tournament");
      expect(result.statut).toBe(TournoiStatut.DRAFT);
      expect(result.jeuId).toBe(testGameId);
    });

    it("should throw ConflictException on duplicate slug", async () => {
      const slug = `duplicate-slug-${Date.now()}`;
      const input: CreateTournoiInput = {
        jeuId: testGameId,
        nom: "Tournament 1",
        slug,
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      // Create the first tournament
      await tournoiService.createTournoi(input);

      // Try to create another with the same slug
      const conflictInput = { ...input, nom: "Tournament 2" };
      await expect(tournoiService.createTournoi(conflictInput)).rejects.toThrow(ConflictException);
    });

    it("should handle EQUIPE mode with team size requirements", async () => {
      const input: CreateTournoiInput = {
        jeuId: testGameId,
        nom: "Team Tournament",
        slug: `team-tournament-${Date.now()}`,
        lieu: TournoiLieu.PRESENTIEL,
        visibilite: TournoiVisibilite.INVITATION,
        modeParticipant: ModeParticipant.EQUIPE,
        modePronostic: ModePronostic.MATCH,
        tailleEquipeMin: 2,
        tailleEquipeMax: 5,
      };

      const result = await tournoiService.createTournoi(input);

      expect(result.modeParticipant).toBe(ModeParticipant.EQUIPE);
      expect(result.tailleEquipeMin).toBe(2);
      expect(result.tailleEquipeMax).toBe(5);
    });
  });

  describe("updateTournoi", () => {
    it("should update a tournament with valid input", async () => {
      const createInput: CreateTournoiInput = {
        jeuId: testGameId,
        nom: "Original Name",
        slug: `update-test-${Date.now()}`,
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      const created = await tournoiService.createTournoi(createInput);
      const updateInput: UpdateTournoiInput = {
        nom: "Updated Name",
        description: "Updated description",
      };

      const updated = await tournoiService.updateTournoi(created.id, updateInput);

      expect(updated.nom).toBe("Updated Name");
      expect(updated.description).toBe("Updated description");
      expect(updated.id).toBe(created.id);
    });

    it("should throw NotFoundException when tournament does not exist", async () => {
      const input: UpdateTournoiInput = { nom: "New Name" };

      await expect(tournoiService.updateTournoi("nonexistent-id", input)).rejects.toThrow(
        NotFoundException,
      );
    });

    it("should throw ForbiddenException when updating LIVE tournament", async () => {
      const createInput: CreateTournoiInput = {
        jeuId: testGameId,
        nom: "Live Tournament",
        slug: `live-test-${Date.now()}`,
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      const created = await tournoiService.createTournoi(createInput);

      // Set the tournament to LIVE status
      await prismaService.tournoi.update({
        where: { id: created.id },
        data: { statut: TournoiStatut.LIVE },
      });

      const updateInput: UpdateTournoiInput = { nom: "New Name" };

      await expect(tournoiService.updateTournoi(created.id, updateInput)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it("should allow updating DRAFT tournament", async () => {
      const createInput: CreateTournoiInput = {
        jeuId: testGameId,
        nom: "Draft Tournament",
        slug: `draft-test-${Date.now()}`,
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      const created = await tournoiService.createTournoi(createInput);
      const updateInput: UpdateTournoiInput = { nom: "Updated Name" };

      const result = await tournoiService.updateTournoi(created.id, updateInput);

      expect(result.nom).toBe("Updated Name");
      expect(result.statut).toBe(TournoiStatut.DRAFT);
    });
  });

  describe("getTournoiById", () => {
    it("should retrieve a tournament by ID", async () => {
      const createInput: CreateTournoiInput = {
        jeuId: testGameId,
        nom: "Get By ID Test",
        slug: `get-by-id-${Date.now()}`,
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      const created = await tournoiService.createTournoi(createInput);
      const result = await tournoiService.getTournoiById(created.id);

      expect(result).toBeDefined();
      expect(result?.id).toBe(created.id);
      expect(result?.nom).toBe("Get By ID Test");
    });

    it("should return null if tournament does not exist", async () => {
      const result = await tournoiService.getTournoiById("nonexistent-id");

      expect(result).toBeNull();
    });
  });

  describe("getTournoiBySlug", () => {
    it("should retrieve a tournament by slug", async () => {
      const slug = `get-by-slug-${Date.now()}`;
      const createInput: CreateTournoiInput = {
        jeuId: testGameId,
        nom: "Get By Slug Test",
        slug,
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      await tournoiService.createTournoi(createInput);
      const result = await tournoiService.getTournoiBySlug(slug);

      expect(result).toBeDefined();
      expect(result?.slug).toBe(slug);
      expect(result?.nom).toBe("Get By Slug Test");
    });

    it("should return null if tournament does not exist", async () => {
      const result = await tournoiService.getTournoiBySlug("nonexistent-slug");

      expect(result).toBeNull();
    });
  });

  describe("listTournois", () => {
    it("should list tournaments with optional filters", async () => {
      const slug = `list-filter-${Date.now()}`;
      const createInput: CreateTournoiInput = {
        jeuId: testGameId,
        nom: "List Filter Test",
        slug,
        lieu: TournoiLieu.EN_LIGNE,
        visibilite: TournoiVisibilite.PUBLIQUE,
        modeParticipant: ModeParticipant.SOLO,
        modePronostic: ModePronostic.MATCH,
      };

      await tournoiService.createTournoi(createInput);

      const result = await tournoiService.listTournois({
        skip: 0,
        take: 10,
        jeuId: testGameId,
      });

      expect(Array.isArray(result)).toBe(true);
      expect(result.length).toBeGreaterThan(0);
    });

    it("should list tournaments without filters", async () => {
      const result = await tournoiService.listTournois();

      expect(Array.isArray(result)).toBe(true);
    });
  });
});
