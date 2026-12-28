import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import type { Jeu } from "@prisma/client";
import { PrismaService } from "../common/prisma/index.js";
import type { CreateJeuInput, JeuListQuery, UpdateJeuInput } from "./jeu.schemas.js";
import type { JeuAvecStatistiques } from "./jeu.types.js";

/** Vrai si l'erreur est une erreur Prisma connue, de ce code. */
export function isPrismaError(
  error: unknown,
  code: string,
): error is PrismaClientKnownRequestError {
  return error instanceof PrismaClientKnownRequestError && error.code === code;
}

@Injectable()
export class JeuService {
  constructor(private readonly prisma: PrismaService) {}

  /** Crée un jeu (admin). Le slug identifie le jeu dans les URL : il est unique. */
  async createJeu(input: CreateJeuInput): Promise<Jeu> {
    try {
      return await this.prisma.jeu.create({
        data: { slug: input.slug, nom: input.nom, editeur: input.editeur ?? null },
      });
    } catch (error) {
      if (isPrismaError(error, "P2002")) {
        throw new ConflictException(`Un jeu avec le slug "${input.slug}" existe déjà`);
      }
      throw error;
    }
  }

  /** Modifie un jeu (admin). Seuls les champs fournis changent. */
  async updateJeu(id: string, input: UpdateJeuInput): Promise<Jeu> {
    try {
      return await this.prisma.jeu.update({
        where: { id },
        data: {
          ...(input.slug !== undefined && { slug: input.slug }),
          ...(input.nom !== undefined && { nom: input.nom }),
          ...(input.editeur !== undefined && { editeur: input.editeur }),
        },
      });
    } catch (error) {
      if (isPrismaError(error, "P2025")) {
        throw new NotFoundException(`Le jeu avec l'ID "${id}" n'existe pas`);
      }
      if (isPrismaError(error, "P2002")) {
        throw new ConflictException(`Un jeu avec le slug "${input.slug}" existe déjà`);
      }
      throw error;
    }
  }

  /**
   * Supprime un jeu (admin), avec ses statistiques.
   *
   * Refusé tant qu'un tournoi s'y rapporte, ou qu'une statistique du jeu a déjà été relevée
   * dans une manche : supprimer le jeu effacerait des résultats. Le message dit lequel des
   * deux bloque, pour que l'admin sache quoi faire.
   */
  async deleteJeu(id: string): Promise<void> {
    const tournois = await this.prisma.tournoi.count({ where: { jeuId: id } });
    if (tournois > 0) {
      throw new ConflictException(
        `Ce jeu est utilisé par ${tournois} tournoi(s) : supprimez ou changez le jeu de ces tournois d'abord`,
      );
    }

    try {
      await this.prisma.jeu.delete({ where: { id } });
    } catch (error) {
      if (isPrismaError(error, "P2025")) {
        throw new NotFoundException(`Le jeu avec l'ID "${id}" n'existe pas`);
      }
      if (isPrismaError(error, "P2003")) {
        throw new ConflictException(
          "Des statistiques de ce jeu ont déjà été relevées dans des manches : le jeu ne peut plus être supprimé",
        );
      }
      throw error;
    }
  }

  /** Un jeu et ses statistiques, par identifiant. `null` s'il n'existe pas. */
  async getJeuById(id: string): Promise<JeuAvecStatistiques | null> {
    return this.prisma.jeu.findUnique({
      where: { id },
      include: { statistiques: { orderBy: [{ createdAt: "asc" }, { cle: "asc" }] } },
    });
  }

  /** Un jeu et ses statistiques, par slug. `null` s'il n'existe pas. */
  async getJeuBySlug(slug: string): Promise<JeuAvecStatistiques | null> {
    return this.prisma.jeu.findUnique({
      where: { slug },
      include: { statistiques: { orderBy: [{ createdAt: "asc" }, { cle: "asc" }] } },
    });
  }

  /** Liste paginée des jeux, par ordre alphabétique. */
  async listJeux(query?: JeuListQuery): Promise<Jeu[]> {
    return this.prisma.jeu.findMany({
      skip: query?.skip,
      take: query?.take,
      orderBy: [{ nom: "asc" }, { id: "asc" }],
    });
  }
}
