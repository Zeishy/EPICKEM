import {
  Injectable,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from "@nestjs/common";
import { PrismaService } from "../common/prisma/index.js";
import type { CreateTournoiInput, UpdateTournoiInput } from "./tournoi.schemas.js";
import { validateTournoiInput } from "./tournoi.schemas.js";
import type { Tournoi } from "@prisma/client";
import { TournoiStatut, TournoiVisibilite } from "@prisma/client";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";

@Injectable()
export class TournoiService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Create a new tournament
   * @param input Tournament data
   * @param _userId ID of the user creating the tournament (for audit if needed)
   * @returns Created tournament
   */
  async createTournoi(input: CreateTournoiInput, _userId?: string): Promise<Tournoi> {
    validateTournoiInput(input);

    try {
      const tournoi = await this.prisma.tournoi.create({
        data: {
          jeuId: input.jeuId,
          nom: input.nom,
          slug: input.slug,
          lieu: input.lieu,
          visibilite: input.visibilite,
          description: input.description || null,
          reglement: input.reglement || null,
          modeParticipant: input.modeParticipant,
          modePronostic: input.modePronostic,
          tailleEquipeMin: input.tailleEquipeMin || null,
          tailleEquipeMax: input.tailleEquipeMax || null,
          commenceAt: input.commenceAt || null,
          termineAt: input.termineAt || null,
          statut: TournoiStatut.DRAFT,
        },
      });

      return tournoi;
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        if (error.code === "P2002") {
          // Unique constraint violation
          const target = error.meta?.target as string[] | undefined;
          if (target?.includes("slug")) {
            throw new ConflictException(`Tournament with slug "${input.slug}" already exists`);
          }
        }
        if (error.code === "P2025") {
          // Record not found
          throw new NotFoundException("Game (jeu) not found");
        }
      }
      throw error;
    }
  }

  /**
   * Update an existing tournament
   * @param id Tournament ID
   * @param input Update data
   * @param _userId ID of the user performing the update (for authorization if needed)
   * @returns Updated tournament
   */
  async updateTournoi(id: string, input: UpdateTournoiInput, _userId?: string): Promise<Tournoi> {
    // Validate the tournament exists
    const tournoi = await this.prisma.tournoi.findUnique({
      where: { id },
    });

    if (!tournoi) {
      throw new NotFoundException(`Tournament with ID "${id}" not found`);
    }

    // Check if tournament can be edited based on status
    if (
      tournoi.statut === TournoiStatut.LIVE ||
      tournoi.statut === TournoiStatut.COMPLETED ||
      tournoi.statut === TournoiStatut.ARCHIVED
    ) {
      throw new ForbiddenException(
        `Cannot modify tournament with status "${tournoi.statut}". Only DRAFT and UPCOMING tournaments can be modified.`,
      );
    }

    validateTournoiInput({ ...tournoi, ...input });

    try {
      const updated = await this.prisma.tournoi.update({
        where: { id },
        data: {
          nom: input.nom !== undefined ? input.nom : undefined,
          slug: input.slug !== undefined ? input.slug : undefined,
          lieu: input.lieu !== undefined ? input.lieu : undefined,
          visibilite: input.visibilite !== undefined ? input.visibilite : undefined,
          description: input.description !== undefined ? input.description : undefined,
          reglement: input.reglement !== undefined ? input.reglement : undefined,
          modeParticipant: input.modeParticipant !== undefined ? input.modeParticipant : undefined,
          modePronostic: input.modePronostic !== undefined ? input.modePronostic : undefined,
          tailleEquipeMin: input.tailleEquipeMin !== undefined ? input.tailleEquipeMin : undefined,
          tailleEquipeMax: input.tailleEquipeMax !== undefined ? input.tailleEquipeMax : undefined,
          commenceAt: input.commenceAt !== undefined ? input.commenceAt : undefined,
          termineAt: input.termineAt !== undefined ? input.termineAt : undefined,
        },
      });

      return updated;
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        if (error.code === "P2002") {
          const target = error.meta?.target as string[] | undefined;
          if (target?.includes("slug")) {
            throw new ConflictException(`Tournament with slug "${input.slug}" already exists`);
          }
        }
      }
      throw error;
    }
  }

  /**
   * Get a tournament by ID
   * @param id Tournament ID
   * @returns Tournament or null
   */
  async getTournoiById(id: string): Promise<Tournoi | null> {
    return this.prisma.tournoi.findUnique({
      where: { id },
    });
  }

  /**
   * Get a tournament by slug
   * @param slug Tournament slug
   * @returns Tournament or null
   */
  async getTournoiBySlug(slug: string): Promise<Tournoi | null> {
    return this.prisma.tournoi.findUnique({
      where: { slug },
    });
  }

  /**
   * List tournaments with optional filtering
   * @param options Filter and pagination options
   * @returns Array of tournaments
   */
  async listTournois(options?: {
    skip?: number;
    take?: number;
    jeuId?: string;
    visibilite?: string;
    statut?: string;
  }): Promise<Tournoi[]> {
    return this.prisma.tournoi.findMany({
      where: {
        jeuId: options?.jeuId,
        ...(options?.visibilite && { visibilite: options.visibilite as TournoiVisibilite }),
        ...(options?.statut && { statut: options.statut as TournoiStatut }),
      },
      skip: options?.skip,
      take: options?.take,
      orderBy: { createdAt: "desc" },
    });
  }
}
