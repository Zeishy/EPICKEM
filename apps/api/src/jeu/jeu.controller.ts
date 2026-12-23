import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Jeu } from "@prisma/client";
import { Public, Roles } from "../auth/decorators/index.js";
import { ZodValidationPipe } from "../common/pipes/index.js";
import { JeuService } from "./jeu.service.js";
import {
  CreateJeuInputSchema,
  JeuListQuerySchema,
  UpdateJeuInputSchema,
  type CreateJeuInput,
  type JeuListQuery,
  type UpdateJeuInput,
} from "./jeu.schemas.js";
import type { JeuAvecStatistiques } from "./jeu.types.js";

@ApiTags("jeux")
@Controller("jeux")
export class JeuController {
  constructor(private readonly jeuService: JeuService) {}

  @Post()
  @Roles("ADMIN")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Créer un jeu",
    description: "Déclarer un jeu (admin uniquement). Ses statistiques se déclarent ensuite.",
  })
  @ApiResponse({ status: 201, description: "Jeu créé" })
  @ApiResponse({ status: 400, description: "Données invalides" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 409, description: "Le slug existe déjà" })
  async create(
    @Body(new ZodValidationPipe(CreateJeuInputSchema)) input: CreateJeuInput,
  ): Promise<Jeu> {
    return this.jeuService.createJeu(input);
  }

  @Patch(":id")
  @Roles("ADMIN")
  @ApiOperation({ summary: "Modifier un jeu", description: "Admin uniquement." })
  @ApiParam({ name: "id", description: "ID du jeu" })
  @ApiResponse({ status: 200, description: "Jeu modifié" })
  @ApiResponse({ status: 400, description: "Données invalides" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Jeu non trouvé" })
  @ApiResponse({ status: 409, description: "Le slug existe déjà" })
  async update(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateJeuInputSchema)) input: UpdateJeuInput,
  ): Promise<Jeu> {
    return this.jeuService.updateJeu(id, input);
  }

  @Delete(":id")
  @Roles("ADMIN")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Supprimer un jeu",
    description:
      "Admin uniquement. Refusé tant qu'un tournoi utilise le jeu ou qu'une de ses statistiques a été relevée dans une manche.",
  })
  @ApiParam({ name: "id", description: "ID du jeu" })
  @ApiResponse({ status: 204, description: "Jeu supprimé" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Jeu non trouvé" })
  @ApiResponse({ status: 409, description: "Le jeu est encore utilisé" })
  async remove(@Param("id") id: string): Promise<void> {
    await this.jeuService.deleteJeu(id);
  }

  // `by-slug/:slug` doit rester déclaré avant `:id`, sinon `:id` capte `/jeux/by-slug/xxx`.
  @Public()
  @Get("by-slug/:slug")
  @ApiOperation({ summary: "Récupérer un jeu par son slug, avec ses statistiques" })
  @ApiParam({ name: "slug", description: "Slug du jeu" })
  @ApiResponse({ status: 200, description: "Jeu trouvé" })
  @ApiResponse({ status: 404, description: "Jeu non trouvé" })
  async getBySlug(@Param("slug") slug: string): Promise<JeuAvecStatistiques> {
    const jeu = await this.jeuService.getJeuBySlug(slug);
    if (!jeu) {
      throw new NotFoundException(`Le jeu avec le slug "${slug}" n'existe pas`);
    }
    return jeu;
  }

  @Public()
  @Get(":id")
  @ApiOperation({ summary: "Récupérer un jeu par son ID, avec ses statistiques" })
  @ApiParam({ name: "id", description: "ID du jeu" })
  @ApiResponse({ status: 200, description: "Jeu trouvé" })
  @ApiResponse({ status: 404, description: "Jeu non trouvé" })
  async getById(@Param("id") id: string): Promise<JeuAvecStatistiques> {
    const jeu = await this.jeuService.getJeuById(id);
    if (!jeu) {
      throw new NotFoundException(`Le jeu avec l'ID "${id}" n'existe pas`);
    }
    return jeu;
  }

  @Public()
  @Get()
  @ApiOperation({
    summary: "Lister les jeux",
    description: "Liste paginée par ordre alphabétique, sans les statistiques.",
  })
  @ApiResponse({ status: 200, description: "Liste des jeux", isArray: true })
  @ApiResponse({ status: 400, description: "Paramètres de requête invalides" })
  async list(
    @Query(new ZodValidationPipe(JeuListQuerySchema)) query: JeuListQuery,
  ): Promise<Jeu[]> {
    return this.jeuService.listJeux(query);
  }
}
