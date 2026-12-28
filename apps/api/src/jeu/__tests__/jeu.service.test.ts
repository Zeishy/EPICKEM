import { describe, expect, it, vi, beforeEach } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { StatistiqueType } from "@prisma/client";
import type { PrismaService } from "../../common/prisma/index.js";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import { JeuService } from "../jeu.service.js";
import { StatistiqueService } from "../statistique.service.js";

/** Erreur Prisma connue, fabriquée sans client : le service ne lit que `code`. */
function prismaError(code: string): PrismaClientKnownRequestError {
  const error = Object.create(PrismaClientKnownRequestError.prototype) as {
    code: string;
    message: string;
  };
  error.code = code;
  error.message = `Prisma ${code}`;
  return error as unknown as PrismaClientKnownRequestError;
}

function fn() {
  return vi.fn();
}

function makePrisma() {
  return {
    jeu: { create: fn(), update: fn(), delete: fn(), findUnique: fn(), findMany: fn() },
    tournoi: { count: fn() },
    statistiqueDefinition: {
      create: fn(),
      update: fn(),
      delete: fn(),
      findFirst: fn(),
      findMany: fn(),
    },
  };
}

const jeu = { id: "jeu-1", slug: "echecs", nom: "Échecs", editeur: null };
const stat = {
  id: "stat-1",
  jeuId: "jeu-1",
  cle: "ouverture",
  libelle: "Ouverture",
  type: StatistiqueType.LISTE,
  options: ["a", "b"],
};

describe("JeuService", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let service: JeuService;

  beforeEach(() => {
    prisma = makePrisma();
    service = new JeuService(prisma as unknown as PrismaService);
  });

  describe("createJeu", () => {
    it("crée le jeu avec un éditeur nul par défaut", async () => {
      prisma.jeu.create.mockResolvedValue(jeu);

      await expect(service.createJeu({ slug: "echecs", nom: "Échecs" })).resolves.toBe(jeu);
      expect(prisma.jeu.create).toHaveBeenCalledWith({
        data: { slug: "echecs", nom: "Échecs", editeur: null },
      });
    });

    it("traduit un slug déjà pris en 409", async () => {
      prisma.jeu.create.mockRejectedValue(prismaError("P2002"));

      await expect(service.createJeu({ slug: "echecs", nom: "x" })).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("laisse remonter une erreur inattendue", async () => {
      const boom = new Error("connexion perdue");
      prisma.jeu.create.mockRejectedValue(boom);

      await expect(service.createJeu({ slug: "a", nom: "x" })).rejects.toBe(boom);
    });
  });

  describe("updateJeu", () => {
    it("n'écrit que les champs fournis, y compris un éditeur remis à null", async () => {
      prisma.jeu.update.mockResolvedValue(jeu);

      await service.updateJeu("jeu-1", { editeur: null });

      expect(prisma.jeu.update).toHaveBeenCalledWith({
        where: { id: "jeu-1" },
        data: { editeur: null },
      });
    });

    it("traduit P2025 en 404 et P2002 en 409", async () => {
      prisma.jeu.update.mockRejectedValueOnce(prismaError("P2025"));
      await expect(service.updateJeu("nope", { nom: "x" })).rejects.toBeInstanceOf(
        NotFoundException,
      );

      prisma.jeu.update.mockRejectedValueOnce(prismaError("P2002"));
      await expect(service.updateJeu("jeu-1", { slug: "pris" })).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe("deleteJeu", () => {
    it("refuse de supprimer un jeu utilisé par des tournois, sans toucher à la base", async () => {
      prisma.tournoi.count.mockResolvedValue(2);

      await expect(service.deleteJeu("jeu-1")).rejects.toThrow("2 tournoi(s)");
      expect(prisma.jeu.delete).not.toHaveBeenCalled();
    });

    it("supprime un jeu libre", async () => {
      prisma.tournoi.count.mockResolvedValue(0);
      prisma.jeu.delete.mockResolvedValue(jeu);

      await expect(service.deleteJeu("jeu-1")).resolves.toBeUndefined();
      expect(prisma.jeu.delete).toHaveBeenCalledWith({ where: { id: "jeu-1" } });
    });

    it("traduit P2025 en 404 et P2003 (statistiques déjà relevées) en 409", async () => {
      prisma.tournoi.count.mockResolvedValue(0);

      prisma.jeu.delete.mockRejectedValueOnce(prismaError("P2025"));
      await expect(service.deleteJeu("nope")).rejects.toBeInstanceOf(NotFoundException);

      prisma.jeu.delete.mockRejectedValueOnce(prismaError("P2003"));
      await expect(service.deleteJeu("jeu-1")).rejects.toThrow("relevées dans des manches");
    });
  });

  describe("lecture", () => {
    it("renvoie null pour un jeu inconnu", async () => {
      prisma.jeu.findUnique.mockResolvedValue(null);

      await expect(service.getJeuById("nope")).resolves.toBeNull();
      await expect(service.getJeuBySlug("nope")).resolves.toBeNull();
    });

    it("inclut les statistiques, dans l'ordre de déclaration", async () => {
      prisma.jeu.findUnique.mockResolvedValue({ ...jeu, statistiques: [stat] });

      await service.getJeuBySlug("echecs");

      expect(prisma.jeu.findUnique).toHaveBeenCalledWith({
        where: { slug: "echecs" },
        include: { statistiques: { orderBy: [{ createdAt: "asc" }, { cle: "asc" }] } },
      });
    });

    it("liste par ordre alphabétique avec la pagination demandée", async () => {
      prisma.jeu.findMany.mockResolvedValue([jeu]);

      await service.listJeux({ skip: 5, take: 10 });

      expect(prisma.jeu.findMany).toHaveBeenCalledWith({
        skip: 5,
        take: 10,
        orderBy: [{ nom: "asc" }, { id: "asc" }],
      });
    });
  });
});

describe("StatistiqueService", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let service: StatistiqueService;

  beforeEach(() => {
    prisma = makePrisma();
    service = new StatistiqueService(prisma as unknown as PrismaService);
  });

  describe("listStatistiques", () => {
    it("répond 404 si le jeu n'existe pas, plutôt qu'une liste vide trompeuse", async () => {
      prisma.jeu.findUnique.mockResolvedValue(null);

      await expect(service.listStatistiques("nope")).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.statistiqueDefinition.findMany).not.toHaveBeenCalled();
    });

    it("liste les statistiques du jeu", async () => {
      prisma.jeu.findUnique.mockResolvedValue({ id: "jeu-1" });
      prisma.statistiqueDefinition.findMany.mockResolvedValue([stat]);

      await expect(service.listStatistiques("jeu-1")).resolves.toStrictEqual([stat]);
    });
  });

  describe("createStatistique", () => {
    it("écrit les choix d'une LISTE", async () => {
      prisma.statistiqueDefinition.create.mockResolvedValue(stat);

      await service.createStatistique("jeu-1", {
        cle: "ouverture",
        libelle: "Ouverture",
        type: StatistiqueType.LISTE,
        options: ["a", "b"],
      });

      expect(prisma.statistiqueDefinition.create).toHaveBeenCalledWith({
        data: {
          jeuId: "jeu-1",
          cle: "ouverture",
          libelle: "Ouverture",
          type: "LISTE",
          options: ["a", "b"],
        },
      });
    });

    it("n'écrit pas de colonne options pour un ENTIER", async () => {
      prisma.statistiqueDefinition.create.mockResolvedValue(stat);

      await service.createStatistique("jeu-1", {
        cle: "kills",
        libelle: "Kills",
        type: StatistiqueType.ENTIER,
        options: null,
      });

      const appel = prisma.statistiqueDefinition.create.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(appel.data).not.toHaveProperty("options");
    });

    it("traduit une clé en double en 409 et un jeu inconnu (P2003) en 404", async () => {
      const input = {
        cle: "kills",
        libelle: "Kills",
        type: StatistiqueType.ENTIER,
      };

      prisma.statistiqueDefinition.create.mockRejectedValueOnce(prismaError("P2002"));
      await expect(service.createStatistique("jeu-1", input)).rejects.toBeInstanceOf(
        ConflictException,
      );

      prisma.statistiqueDefinition.create.mockRejectedValueOnce(prismaError("P2003"));
      await expect(service.createStatistique("nope", input)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe("updateStatistique", () => {
    it("répond 404 si la statistique appartient à un autre jeu", async () => {
      prisma.statistiqueDefinition.findFirst.mockResolvedValue(null);

      await expect(
        service.updateStatistique("autre-jeu", "stat-1", { libelle: "x" }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.statistiqueDefinition.findFirst).toHaveBeenCalledWith({
        where: { id: "stat-1", jeuId: "autre-jeu" },
      });
      expect(prisma.statistiqueDefinition.update).not.toHaveBeenCalled();
    });

    it("refuse des choix sur une statistique qui n'est pas une LISTE", async () => {
      prisma.statistiqueDefinition.findFirst.mockResolvedValue({
        ...stat,
        type: StatistiqueType.ENTIER,
      });

      await expect(
        service.updateStatistique("jeu-1", "stat-1", { options: ["a", "b"] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.statistiqueDefinition.update).not.toHaveBeenCalled();
    });

    it("met à jour le libellé et les choix d'une LISTE", async () => {
      prisma.statistiqueDefinition.findFirst.mockResolvedValue(stat);
      prisma.statistiqueDefinition.update.mockResolvedValue(stat);

      await service.updateStatistique("jeu-1", "stat-1", {
        libelle: "Nouveau",
        options: ["x", "y", "z"],
      });

      expect(prisma.statistiqueDefinition.update).toHaveBeenCalledWith({
        where: { id: "stat-1" },
        data: { libelle: "Nouveau", options: ["x", "y", "z"] },
      });
    });
  });

  describe("deleteStatistique", () => {
    it("répond 404 si la statistique n'existe pas sur ce jeu", async () => {
      prisma.statistiqueDefinition.findFirst.mockResolvedValue(null);

      await expect(service.deleteStatistique("jeu-1", "nope")).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it("refuse (409) une statistique déjà relevée dans une manche", async () => {
      prisma.statistiqueDefinition.findFirst.mockResolvedValue(stat);
      prisma.statistiqueDefinition.delete.mockRejectedValue(prismaError("P2003"));

      await expect(service.deleteStatistique("jeu-1", "stat-1")).rejects.toThrow(
        "déjà été relevée",
      );
    });

    it("supprime une statistique jamais relevée", async () => {
      prisma.statistiqueDefinition.findFirst.mockResolvedValue(stat);
      prisma.statistiqueDefinition.delete.mockResolvedValue(stat);

      await expect(service.deleteStatistique("jeu-1", "stat-1")).resolves.toBeUndefined();
      expect(prisma.statistiqueDefinition.delete).toHaveBeenCalledWith({ where: { id: "stat-1" } });
    });
  });
});
