import { describe, it, expect, beforeEach, vi } from "vitest";
import { PronosticService } from "../pronostic.service.js";
import type { PrismaService } from "../../common/prisma/index.js";
import { NotFoundException, ConflictException } from "@nestjs/common";

function fn() {
  return vi.fn();
}

function makePrisma() {
  return {
    utilisateur: { findUnique: fn() },
    match: { findUnique: fn() },
    matchParticipant: { findUnique: fn() },
    pronostic: {
      findUnique: fn(),
      create: fn(),
      findMany: fn(),
      update: fn(),
      delete: fn(),
    },
  };
}

describe("PronosticService", () => {
  let service: PronosticService;
  let prisma: ReturnType<typeof makePrisma>;

  beforeEach(() => {
    prisma = makePrisma();
    service = new PronosticService(prisma as unknown as PrismaService);
  });

  describe("createPronostic", () => {
    it("should throw NotFoundException if utilisateur does not exist", async () => {
      prisma.utilisateur.findUnique.mockResolvedValueOnce(null);

      await expect(
        service.createPronostic({
          utilisateurId: "user-123",
          matchId: "match-123",
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("should throw NotFoundException if match does not exist", async () => {
      prisma.utilisateur.findUnique.mockResolvedValueOnce({
        id: "user-123",
      });
      prisma.match.findUnique.mockResolvedValueOnce(null);

      await expect(
        service.createPronostic({
          utilisateurId: "user-123",
          matchId: "match-123",
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("should throw ConflictException if match is completed", async () => {
      prisma.utilisateur.findUnique.mockResolvedValueOnce({
        id: "user-123",
      });
      prisma.match.findUnique.mockResolvedValueOnce({
        id: "match-123",
        statut: "COMPLETED",
        etape: {
          tournoi: { id: "tournoi-123" },
        },
      });

      await expect(
        service.createPronostic({
          utilisateurId: "user-123",
          matchId: "match-123",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("should throw ConflictException if mode pronostic does not allow match-by-match", async () => {
      prisma.utilisateur.findUnique.mockResolvedValueOnce({
        id: "user-123",
      });
      prisma.match.findUnique.mockResolvedValueOnce({
        id: "match-123",
        statut: "SCHEDULED",
        etape: {
          tournoi: { id: "tournoi-123", modePronostic: "ARBRE" },
        },
      });

      await expect(
        service.createPronostic({
          utilisateurId: "user-123",
          matchId: "match-123",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("should create a pronostic successfully with MATCH mode", async () => {
      prisma.utilisateur.findUnique.mockResolvedValueOnce({
        id: "user-123",
      });
      prisma.match.findUnique.mockResolvedValueOnce({
        id: "match-123",
        statut: "SCHEDULED",
        etape: {
          tournoi: { id: "tournoi-123", modePronostic: "MATCH" },
        },
      });
      prisma.pronostic.findUnique.mockResolvedValueOnce(null);
      prisma.pronostic.create.mockResolvedValueOnce({
        id: "pronostic-123",
        utilisateurId: "user-123",
        matchId: "match-123",
        statut: "SUBMITTED",
        pointsObtenus: 0,
        soumisAt: new Date(),
        evalueAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.createPronostic({
        utilisateurId: "user-123",
        matchId: "match-123",
      });

      expect(result.id).toBe("pronostic-123");
      expect(result.statut).toBe("SUBMITTED");
    });

    it("should create a pronostic successfully with LES_DEUX mode", async () => {
      prisma.utilisateur.findUnique.mockResolvedValueOnce({
        id: "user-123",
      });
      prisma.match.findUnique.mockResolvedValueOnce({
        id: "match-123",
        statut: "SCHEDULED",
        etape: {
          tournoi: { id: "tournoi-123", modePronostic: "LES_DEUX" },
        },
      });
      prisma.pronostic.findUnique.mockResolvedValueOnce(null);
      prisma.pronostic.create.mockResolvedValueOnce({
        id: "pronostic-456",
        utilisateurId: "user-123",
        matchId: "match-123",
        statut: "SUBMITTED",
        pointsObtenus: 0,
        soumisAt: new Date(),
        evalueAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.createPronostic({
        utilisateurId: "user-123",
        matchId: "match-123",
      });

      expect(result.id).toBe("pronostic-456");
      expect(result.statut).toBe("SUBMITTED");
    });
  });

  describe("updatePronostic", () => {
    it("should throw NotFoundException if pronostic does not exist", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce(null);

      await expect(
        service.updatePronostic("pronostic-123", {
          gagnantPredictionId: "participant-123",
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("should throw ConflictException if pronostic is LOCKED", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "LOCKED",
        matchId: "match-123",
      });

      await expect(
        service.updatePronostic("pronostic-123", {
          gagnantPredictionId: "participant-123",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("should throw ConflictException if pronostic is SCORED", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "SCORED",
        matchId: "match-123",
      });

      await expect(
        service.updatePronostic("pronostic-123", {
          gagnantPredictionId: "participant-123",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("should throw ConflictException if pronostic is CANCELED", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "CANCELED",
        matchId: "match-123",
      });

      await expect(
        service.updatePronostic("pronostic-123", {
          gagnantPredictionId: "participant-123",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("should throw ConflictException if match is completed", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "SUBMITTED",
        matchId: "match-123",
      });
      prisma.match.findUnique.mockResolvedValueOnce({
        id: "match-123",
        statut: "COMPLETED",
      });

      await expect(
        service.updatePronostic("pronostic-123", {
          gagnantPredictionId: "participant-123",
        }),
      ).rejects.toThrow(ConflictException);
    });

    it("should update a pronostic successfully", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "SUBMITTED",
        matchId: "match-123",
        utilisateurId: "user-123",
      });
      prisma.match.findUnique.mockResolvedValueOnce({
        id: "match-123",
        statut: "SCHEDULED",
      });
      prisma.matchParticipant.findUnique.mockResolvedValueOnce({
        id: "participant-123",
        matchId: "match-123",
      });
      prisma.pronostic.update.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "SUBMITTED",
        matchId: "match-123",
        utilisateurId: "user-123",
        pointsObtenus: 0,
        soumisAt: new Date(),
        evalueAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.updatePronostic("pronostic-123", {
        gagnantPredictionId: "participant-123",
      });

      expect(result.id).toBe("pronostic-123");
      expect(result.statut).toBe("SUBMITTED");
    });
  });

  describe("lockPronostic", () => {
    it("should throw NotFoundException if pronostic does not exist", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce(null);

      await expect(service.lockPronostic("pronostic-123")).rejects.toThrow(NotFoundException);
    });

    it("should throw ConflictException if pronostic is not SUBMITTED", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "LOCKED",
        matchId: "match-123",
      });

      await expect(service.lockPronostic("pronostic-123")).rejects.toThrow(ConflictException);
    });

    it("should lock a pronostic successfully", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "SUBMITTED",
        matchId: "match-123",
        utilisateurId: "user-123",
      });
      prisma.pronostic.update.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "LOCKED",
        matchId: "match-123",
        utilisateurId: "user-123",
        pointsObtenus: 0,
        soumisAt: new Date(),
        evalueAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.lockPronostic("pronostic-123");

      expect(result.statut).toBe("LOCKED");
    });
  });

  describe("cancelPronostic", () => {
    it("should throw NotFoundException if pronostic does not exist", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce(null);

      await expect(service.cancelPronostic("pronostic-123")).rejects.toThrow(NotFoundException);
    });

    it("should cancel a pronostic successfully", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "SUBMITTED",
        matchId: "match-123",
      });
      prisma.pronostic.update.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "CANCELED",
        matchId: "match-123",
        utilisateurId: "user-123",
        pointsObtenus: 0,
        soumisAt: new Date(),
        evalueAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.cancelPronostic("pronostic-123");

      expect(result.statut).toBe("CANCELED");
    });
  });

  describe("deletePronostic", () => {
    it("should throw NotFoundException if pronostic does not exist", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce(null);

      await expect(service.deletePronostic("pronostic-123")).rejects.toThrow(NotFoundException);
    });

    it("should delete a pronostic successfully", async () => {
      prisma.pronostic.findUnique.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "SUBMITTED",
        matchId: "match-123",
      });
      prisma.pronostic.delete.mockResolvedValueOnce({
        id: "pronostic-123",
        statut: "SUBMITTED",
        matchId: "match-123",
        utilisateurId: "user-123",
        pointsObtenus: 0,
        soumisAt: new Date(),
        evalueAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await service.deletePronostic("pronostic-123");

      expect(prisma.pronostic.delete).toHaveBeenCalledWith({
        where: { id: "pronostic-123" },
      });
    });
  });
});
