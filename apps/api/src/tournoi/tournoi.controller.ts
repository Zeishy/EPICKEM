import {
  Controller,
  Post,
  Patch,
  Get,
  Param,
  Body,
  HttpCode,
  HttpStatus,
  Req,
  Query,
  UseGuards,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { TournoiService } from "./tournoi.service.js";
import { ZodValidationPipe } from "../common/pipes/index.js";
import {
  CreateTournoiInputSchema,
  UpdateTournoiInputSchema,
  TournoiListQuerySchema,
  type CreateTournoiInput,
  type UpdateTournoiInput,
  type TournoiListQuery,
} from "./tournoi.schemas.js";
import { JwtAuthGuard, OptionalJwtAuthGuard } from "../auth/guards/index.js";
import { Public } from "../auth/decorators/index.js";
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery } from "@nestjs/swagger";
import type { Tournoi } from "@prisma/client";
import type { Request as ExpressRequest } from "express";
import type { AuthUser } from "../auth/auth.types.js";

@ApiTags("tournois")
@Controller("tournois")
export class TournoiController {
  constructor(private readonly tournoiService: TournoiService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Créer un tournoi",
    description:
      "Créer un nouveau tournoi (admin uniquement). Le tournoi est créé en statut DRAFT.",
  })
  @ApiResponse({
    status: 201,
    description: "Tournoi créé avec succès",
    schema: {
      example: {
        id: "cljq4z5k80000qz088z4z4z4z",
        nom: "EVO 2024",
        slug: "evo-2024",
        statut: "DRAFT",
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: "Données invalides",
  })
  @ApiResponse({
    status: 401,
    description: "Non authentifié",
  })
  @ApiResponse({
    status: 403,
    description: "Accès refusé (non admin)",
  })
  @ApiResponse({
    status: 409,
    description: "Le slug existe déjà",
  })
  async create(
    @Body(new ZodValidationPipe(CreateTournoiInputSchema)) input: CreateTournoiInput,
    @Req() req: ExpressRequest,
  ): Promise<Tournoi> {
    const user = req.user as AuthUser;
    if (user.role !== "ADMIN") {
      throw new ForbiddenException("Seuls les administrateurs peuvent créer des tournois");
    }
    return this.tournoiService.createTournoi(input, user.id);
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Modifier un tournoi",
    description:
      "Modifier un tournoi existant (admin uniquement). Seuls les tournois en statut DRAFT et UPCOMING peuvent être modifiés.",
  })
  @ApiParam({
    name: "id",
    description: "ID du tournoi",
  })
  @ApiResponse({
    status: 200,
    description: "Tournoi modifié avec succès",
  })
  @ApiResponse({
    status: 400,
    description: "Données invalides",
  })
  @ApiResponse({
    status: 401,
    description: "Non authentifié",
  })
  @ApiResponse({
    status: 403,
    description: "Accès refusé (tournoi en statut immuable ou non admin)",
  })
  @ApiResponse({
    status: 404,
    description: "Tournoi non trouvé",
  })
  async update(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateTournoiInputSchema)) input: UpdateTournoiInput,
    @Req() req: ExpressRequest,
  ): Promise<Tournoi> {
    const user = req.user as AuthUser;
    if (user.role !== "ADMIN") {
      throw new ForbiddenException("Seuls les administrateurs peuvent modifier des tournois");
    }
    return this.tournoiService.updateTournoi(id, input, user.id);
  }

  @Public()
  @Get("by-slug/:slug")
  @UseGuards(OptionalJwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Récupérer un tournoi par son slug",
    description:
      "Récupérer les détails d'un tournoi via son identifiant URL. Les tournois privés ne sont visibles que pour les administrateurs.",
  })
  @ApiParam({
    name: "slug",
    description: "Slug du tournoi",
  })
  @ApiResponse({
    status: 200,
    description: "Tournoi trouvé",
  })
  @ApiResponse({
    status: 404,
    description: "Tournoi non trouvé (ou privé et non autorisé)",
  })
  async getBySlug(@Param("slug") slug: string, @Req() req: ExpressRequest): Promise<Tournoi> {
    const user = req.user as unknown as AuthUser | undefined;
    const tournoi = await this.tournoiService.getTournoiBySlug(slug, user);
    if (!tournoi) {
      throw new NotFoundException(`Le tournoi avec le slug "${slug}" n'existe pas`);
    }
    return tournoi;
  }

  @Public()
  @Get(":id")
  @UseGuards(OptionalJwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Récupérer un tournoi par son ID",
    description:
      "Récupérer les détails d'un tournoi via son identifiant unique. Les tournois privés ne sont visibles que pour les administrateurs.",
  })
  @ApiParam({
    name: "id",
    description: "ID du tournoi",
  })
  @ApiResponse({
    status: 200,
    description: "Tournoi trouvé",
  })
  @ApiResponse({
    status: 404,
    description: "Tournoi non trouvé (ou privé et non autorisé)",
  })
  async getById(@Param("id") id: string, @Req() req: ExpressRequest): Promise<Tournoi> {
    const user = req.user as unknown as AuthUser | undefined;
    const tournoi = await this.tournoiService.getTournoiById(id, user);
    if (!tournoi) {
      throw new NotFoundException(`Le tournoi avec l'ID "${id}" n'existe pas`);
    }
    return tournoi;
  }

  @Public()
  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Lister les tournois",
    description:
      "Récupérer une liste de tournois avec filtres optionnels. Les utilisateurs non-admin ne voient que les tournois publics.",
  })
  @ApiQuery({
    name: "skip",
    description: "Nombre de tournois à sauter pour la pagination",
    required: false,
  })
  @ApiQuery({
    name: "take",
    description: "Nombre de tournois à retourner (max 100)",
    required: false,
  })
  @ApiQuery({
    name: "jeuId",
    description: "Filtrer par ID de jeu",
    required: false,
  })
  @ApiQuery({
    name: "visibilite",
    description: "Filtrer par visibilité (PUBLIQUE ou INVITATION)",
    required: false,
  })
  @ApiQuery({
    name: "statut",
    description: "Filtrer par statut",
    required: false,
  })
  @ApiResponse({
    status: 200,
    description: "Liste des tournois",
    isArray: true,
  })
  @ApiResponse({
    status: 400,
    description: "Paramètres de requête invalides",
  })
  async list(
    @Query(new ZodValidationPipe(TournoiListQuerySchema)) query: TournoiListQuery,
    @Req() req: ExpressRequest,
  ): Promise<Tournoi[]> {
    const user = req.user as AuthUser | undefined;
    return this.tournoiService.listTournois(query, user);
  }
}
