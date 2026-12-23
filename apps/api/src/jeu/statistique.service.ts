import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { StatistiqueType } from "@prisma/client";
import type { StatistiqueDefinition } from "@prisma/client";
import { PrismaService } from "../common/prisma/index.js";
import { isPrismaError } from "./jeu.service.js";
import type { CreateStatistiqueInput, UpdateStatistiqueInput } from "./jeu.schemas.js";

@Injectable()
export class StatistiqueService {
  constructor(private readonly prisma: PrismaService) {}

  /** Les statistiques d'un jeu, dans l'ordre où l'admin les a déclarées. */
  async listStatistiques(jeuId: string): Promise<StatistiqueDefinition[]> {
    await this.assertJeuExists(jeuId);
    return this.prisma.statistiqueDefinition.findMany({
      where: { jeuId },
      orderBy: [{ createdAt: "asc" }, { cle: "asc" }],
    });
  }

  /** Déclare une statistique sur un jeu (admin). La clé est unique au sein du jeu. */
  async createStatistique(
    jeuId: string,
    input: CreateStatistiqueInput,
  ): Promise<StatistiqueDefinition> {
    try {
      return await this.prisma.statistiqueDefinition.create({
        data: {
          jeuId,
          cle: input.cle,
          libelle: input.libelle,
          type: input.type,
          // Colonne JSON facultative : on n'écrit rien (NULL) pour les types sans choix.
          ...(input.options ? { options: input.options } : {}),
        },
      });
    } catch (error) {
      if (isPrismaError(error, "P2002")) {
        throw new ConflictException(`Ce jeu a déjà une statistique avec la clé "${input.cle}"`);
      }
      if (isPrismaError(error, "P2003")) {
        throw new NotFoundException(`Le jeu avec l'ID "${jeuId}" n'existe pas`);
      }
      throw error;
    }
  }

  /**
   * Modifie le libellé ou les choix d'une statistique (admin). Le type et la clé sont
   * immuables, voir `UpdateStatistiqueInputSchema`.
   */
  async updateStatistique(
    jeuId: string,
    id: string,
    input: UpdateStatistiqueInput,
  ): Promise<StatistiqueDefinition> {
    const existante = await this.prisma.statistiqueDefinition.findFirst({ where: { id, jeuId } });
    if (!existante) {
      throw new NotFoundException(`La statistique "${id}" n'existe pas sur ce jeu`);
    }

    if (input.options !== undefined && existante.type !== StatistiqueType.LISTE) {
      throw new BadRequestException(
        `Seule une statistique de type LISTE a des choix (cette statistique est de type ${existante.type})`,
      );
    }

    try {
      return await this.prisma.statistiqueDefinition.update({
        where: { id },
        data: {
          ...(input.libelle !== undefined && { libelle: input.libelle }),
          ...(input.options !== undefined && { options: input.options }),
        },
      });
    } catch (error) {
      if (isPrismaError(error, "P2025")) {
        throw new NotFoundException(`La statistique "${id}" n'existe pas sur ce jeu`);
      }
      throw error;
    }
  }

  /**
   * Supprime une statistique (admin). Refusé si elle a déjà été relevée dans une manche :
   * ses valeurs partiraient avec elle, ou resteraient sans définition.
   */
  async deleteStatistique(jeuId: string, id: string): Promise<void> {
    const existante = await this.prisma.statistiqueDefinition.findFirst({ where: { id, jeuId } });
    if (!existante) {
      throw new NotFoundException(`La statistique "${id}" n'existe pas sur ce jeu`);
    }

    try {
      await this.prisma.statistiqueDefinition.delete({ where: { id } });
    } catch (error) {
      if (isPrismaError(error, "P2025")) {
        throw new NotFoundException(`La statistique "${id}" n'existe pas sur ce jeu`);
      }
      if (isPrismaError(error, "P2003")) {
        throw new ConflictException(
          "Cette statistique a déjà été relevée dans des manches : elle ne peut plus être supprimée",
        );
      }
      throw error;
    }
  }

  private async assertJeuExists(jeuId: string): Promise<void> {
    const jeu = await this.prisma.jeu.findUnique({ where: { id: jeuId }, select: { id: true } });
    if (!jeu) {
      throw new NotFoundException(`Le jeu avec l'ID "${jeuId}" n'existe pas`);
    }
  }
}
