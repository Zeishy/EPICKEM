import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from "@nestjs/common";
import { PrismaService } from "../common/prisma/index.js";
import type {
  CreateTournoiInput,
  UpdateTournoiInput,
  TournoiListQuery,
} from "./tournoi.schemas.js";
import type { Tournoi } from "@prisma/client";
import { Prisma, TournoiStatut, TournoiVisibilite, ModeParticipant } from "@prisma/client";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import type { AuthUser } from "../auth/auth.types.js";
import { promouvoirApresChangementDePlaces } from "../inscription/liste-attente.js";

@Injectable()
export class TournoiService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Create a new tournament (admin only)
   * @param input Tournament data
   * @param _userId ID of the user creating the tournament. Inutilisé : le modèle Prisma
   *   `Tournoi` n'a aucune colonne d'auteur, donc la création n'est pas tracée.
   *   TODO: ajouter `creeParId` au schéma et le renseigner ici.
   * @returns Created tournament
   */
  async createTournoi(input: CreateTournoiInput, _userId: string): Promise<Tournoi> {
    try {
      const tournoi = await this.prisma.tournoi.create({
        data: {
          jeuId: input.jeuId,
          nom: input.nom,
          slug: input.slug,
          lieu: input.lieu,
          visibilite: input.visibilite,
          description: input.description ?? null,
          reglement: input.reglement ?? null,
          modeParticipant: input.modeParticipant,
          modePronostic: input.modePronostic,
          // Absent : le défaut de la base (inscriptions ouvertes).
          ...(input.modeInscription !== undefined && { modeInscription: input.modeInscription }),
          places: input.places ?? null,
          ...(input.champsInscription && { champsInscription: input.champsInscription }),
          tailleEquipeMin: input.tailleEquipeMin ?? null,
          tailleEquipeMax: input.tailleEquipeMax ?? null,
          commenceAt: input.commenceAt ?? null,
          termineAt: input.termineAt ?? null,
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
            throw new ConflictException(`Un tournoi avec le slug "${input.slug}" existe déjà`);
          }
        }
        if (error.code === "P2003") {
          // Foreign key constraint violation
          throw new NotFoundException("Le jeu spécifié n'existe pas");
        }
      }
      throw error;
    }
  }

  /**
   * Update an existing tournament (admin only)
   * @param id Tournament ID
   * @param input Update data
   * @param _userId ID of the user performing the update. Inutilisé, même raison que dans
   *   createTournoi : aucune colonne d'auteur sur le modèle.
   * @returns Updated tournament
   */
  async updateTournoi(id: string, input: UpdateTournoiInput, _userId: string): Promise<Tournoi> {
    // Validate the tournament exists
    const tournoi = await this.prisma.tournoi.findUnique({
      where: { id },
    });

    if (!tournoi) {
      throw new NotFoundException(`Le tournoi avec l'ID "${id}" n'existe pas`);
    }

    // Check if tournament can be edited based on status
    if (
      tournoi.statut === TournoiStatut.LIVE ||
      tournoi.statut === TournoiStatut.COMPLETED ||
      tournoi.statut === TournoiStatut.ARCHIVED
    ) {
      throw new ForbiddenException(
        `Impossible de modifier un tournoi avec le statut "${tournoi.statut}". Seuls les tournois en DRAFT et UPCOMING peuvent être modifiés.`,
      );
    }

    // Merge the update with existing tournament to get the final state
    const merged: Tournoi = {
      ...tournoi,
      nom: input.nom ?? tournoi.nom,
      slug: input.slug ?? tournoi.slug,
      lieu: input.lieu ?? tournoi.lieu,
      visibilite: input.visibilite ?? tournoi.visibilite,
      description: input.description !== undefined ? input.description : tournoi.description,
      reglement: input.reglement !== undefined ? input.reglement : tournoi.reglement,
      modeParticipant: input.modeParticipant ?? tournoi.modeParticipant,
      modePronostic: input.modePronostic ?? tournoi.modePronostic,
      tailleEquipeMin:
        input.tailleEquipeMin !== undefined ? input.tailleEquipeMin : tournoi.tailleEquipeMin,
      tailleEquipeMax:
        input.tailleEquipeMax !== undefined ? input.tailleEquipeMax : tournoi.tailleEquipeMax,
      commenceAt: input.commenceAt !== undefined ? input.commenceAt : tournoi.commenceAt,
      termineAt: input.termineAt !== undefined ? input.termineAt : tournoi.termineAt,
    };

    // ✅ VALIDATE BEFORE WRITING TO DATABASE
    this.validateTournoiInvariants(merged);

    try {
      const updated = await this.prisma.tournoi.update({
        where: { id },
        data: {
          ...(input.nom !== undefined && { nom: input.nom }),
          ...(input.slug !== undefined && { slug: input.slug }),
          ...(input.lieu !== undefined && { lieu: input.lieu }),
          ...(input.visibilite !== undefined && { visibilite: input.visibilite }),
          ...(input.description !== undefined && { description: input.description }),
          ...(input.reglement !== undefined && { reglement: input.reglement }),
          ...(input.modeParticipant !== undefined && { modeParticipant: input.modeParticipant }),
          ...(input.modePronostic !== undefined && { modePronostic: input.modePronostic }),
          ...(input.modeInscription !== undefined && { modeInscription: input.modeInscription }),
          ...(input.places !== undefined && { places: input.places }),
          ...(input.champsInscription !== undefined && {
            // `null` efface la colonne : en JSON, il faut `DbNull`, pas un `null` JavaScript.
            champsInscription: input.champsInscription ?? Prisma.DbNull,
          }),
          ...(input.tailleEquipeMin !== undefined && { tailleEquipeMin: input.tailleEquipeMin }),
          ...(input.tailleEquipeMax !== undefined && { tailleEquipeMax: input.tailleEquipeMax }),
          ...(input.commenceAt !== undefined && { commenceAt: input.commenceAt }),
          ...(input.termineAt !== undefined && { termineAt: input.termineAt }),
        },
      });

      // Plus de places : ceux de la liste d'attente que la hausse fait entrer sont confirmés.
      // Une baisse n'évince personne, elle bloque seulement les nouvelles confirmations.
      if (input.places !== undefined && updated.places !== tournoi.places) {
        await promouvoirApresChangementDePlaces(this.prisma, id);
      }

      return updated;
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        if (error.code === "P2002") {
          const target = error.meta?.target as string[] | undefined;
          if (target?.includes("slug")) {
            throw new ConflictException(`Un tournoi avec le slug "${input.slug}" existe déjà`);
          }
        }
      }
      throw error;
    }
  }

  /**
   * Get a tournament by ID, respecting visibility rules
   * @param id Tournament ID
   * @param currentUser Current authenticated user (optional)
   * @returns Tournament or null
   */
  async getTournoiById(id: string, currentUser?: AuthUser): Promise<Tournoi | null> {
    const tournoi = await this.prisma.tournoi.findUnique({
      where: { id },
    });

    if (!tournoi) {
      return null;
    }

    // Check visibility: private tournaments are invisible to non-admins
    if (
      tournoi.visibilite === TournoiVisibilite.INVITATION &&
      (!currentUser || currentUser.role !== "ADMIN")
    ) {
      return null;
    }

    return tournoi;
  }

  /**
   * Get a tournament by slug, respecting visibility rules
   * @param slug Tournament slug
   * @param currentUser Current authenticated user (optional)
   * @returns Tournament or null
   */
  async getTournoiBySlug(slug: string, currentUser?: AuthUser): Promise<Tournoi | null> {
    const tournoi = await this.prisma.tournoi.findUnique({
      where: { slug },
    });

    if (!tournoi) {
      return null;
    }

    // Check visibility: private tournaments are invisible to non-admins
    if (
      tournoi.visibilite === TournoiVisibilite.INVITATION &&
      (!currentUser || currentUser.role !== "ADMIN")
    ) {
      return null;
    }

    return tournoi;
  }

  /**
   * List tournaments with optional filtering and visibility rules
   * @param options Filter and pagination options
   * @param currentUser Current authenticated user (optional)
   * @returns Array of tournaments
   */
  async listTournois(options?: TournoiListQuery, currentUser?: AuthUser): Promise<Tournoi[]> {
    const isAdmin = currentUser?.role === "ADMIN";

    // Un non-admin qui filtre explicitement sur une visibilité qu'il n'a pas le droit de voir
    // n'a rien à voir : on renvoie une liste vide, plutôt que d'écraser son filtre en silence
    // et de lui servir les tournois publics — ce qui ressemblerait à un bug d'affichage.
    if (!isAdmin && options?.visibilite && options.visibilite !== TournoiVisibilite.PUBLIQUE) {
      return [];
    }

    return await this.prisma.tournoi.findMany({
      where: {
        jeuId: options?.jeuId,
        ...(options?.statut && { statut: options.statut }),
        // Only admins can see private tournaments
        ...(isAdmin
          ? options?.visibilite && { visibilite: options.visibilite }
          : { visibilite: TournoiVisibilite.PUBLIQUE }),
      },
      skip: options?.skip,
      take: options?.take,
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Validate cross-field invariants on the final tournament state
   * Called after merging an update patch with existing tournament
   * @param tournoi The final tournament state to validate
   * @throws BadRequestException if invariants are violated
   */
  private validateTournoiInvariants(tournoi: Tournoi): void {
    // If EQUIPE mode, both team sizes must be defined
    if (tournoi.modeParticipant === ModeParticipant.EQUIPE) {
      if (!tournoi.tailleEquipeMin || !tournoi.tailleEquipeMax) {
        throw new BadRequestException(
          "Un tournoi en mode ÉQUIPE doit avoir tailleEquipeMin et tailleEquipeMax",
        );
      }
      // Min must not exceed max
      if (tournoi.tailleEquipeMin > tournoi.tailleEquipeMax) {
        throw new BadRequestException(
          "tailleEquipeMin ne peut pas être supérieur à tailleEquipeMax",
        );
      }
    }

    // If both dates are set, start must be before end
    if (tournoi.commenceAt && tournoi.termineAt) {
      if (tournoi.commenceAt >= tournoi.termineAt) {
        throw new BadRequestException("commenceAt doit être antérieur à termineAt");
      }
    }
  }
}
