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
import type { Pronostic } from "@prisma/client";
import { Public } from "../auth/decorators/index.js";
import { ZodValidationPipe } from "../common/pipes/index.js";
import { PronosticService } from "./pronostic.service.js";
import {
  CreatePronosticInputSchema,
  PronosticListQuerySchema,
  UpdatePronosticInputSchema,
  type CreatePronosticInput,
  type PronosticListQuery,
  type UpdatePronosticInput,
} from "./pronostic.schemas.js";

@ApiTags("pronostics")
@Controller("pronostics")
export class PronosticController {
  constructor(private readonly pronosticService: PronosticService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Soumettre un pronostic",
    description: "Crée un nouveau pronostic sur un match. L'utilisateur doit être authentifié.",
  })
  @ApiResponse({ status: 201, description: "Pronostic créé" })
  @ApiResponse({ status: 400, description: "Données invalides" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 404, description: "Utilisateur ou match non trouvé" })
  @ApiResponse({ status: 409, description: "Conflict (match terminé, pronostic déjà existant)" })
  async create(
    @Body(new ZodValidationPipe(CreatePronosticInputSchema)) input: CreatePronosticInput,
  ): Promise<Pronostic> {
    return this.pronosticService.createPronostic(input);
  }

  @Get()
  @Public()
  @ApiOperation({
    summary: "Lister les pronostics",
    description: "Liste paginée des pronostics.",
  })
  @ApiResponse({ status: 200, description: "Liste des pronostics", isArray: true })
  @ApiResponse({ status: 400, description: "Paramètres de requête invalides" })
  async list(
    @Query(new ZodValidationPipe(PronosticListQuerySchema)) query: PronosticListQuery,
  ): Promise<Pronostic[]> {
    return this.pronosticService.listPronostics(query);
  }

  @Get("match/:matchId")
  @Public()
  @ApiOperation({
    summary: "Lister les pronostics sur un match",
    description: "Liste tous les pronostics sur un match spécifique.",
  })
  @ApiParam({ name: "matchId", description: "ID du match" })
  @ApiResponse({ status: 200, description: "Pronostics du match", isArray: true })
  @ApiResponse({ status: 404, description: "Match non trouvé" })
  async listForMatch(@Param("matchId") matchId: string): Promise<Pronostic[]> {
    return this.pronosticService.listPronosticsForMatch(matchId);
  }

  @Get("utilisateur/:utilisateurId")
  @Public()
  @ApiOperation({
    summary: "Lister les pronostics d'un utilisateur",
    description: "Liste tous les pronostics d'un utilisateur spécifique.",
  })
  @ApiParam({ name: "utilisateurId", description: "ID de l'utilisateur" })
  @ApiResponse({ status: 200, description: "Pronostics de l'utilisateur", isArray: true })
  @ApiResponse({ status: 404, description: "Utilisateur non trouvé" })
  async listForUtilisateur(@Param("utilisateurId") utilisateurId: string): Promise<Pronostic[]> {
    return this.pronosticService.listPronosticsForUtilisateur(utilisateurId);
  }

  @Get(":id")
  @Public()
  @ApiOperation({
    summary: "Récupérer un pronostic par son ID",
  })
  @ApiParam({ name: "id", description: "ID du pronostic" })
  @ApiResponse({ status: 200, description: "Pronostic trouvé" })
  @ApiResponse({ status: 404, description: "Pronostic non trouvé" })
  async getById(@Param("id") id: string): Promise<Pronostic> {
    const pronostic = await this.pronosticService.getPronostic(id);
    if (!pronostic) {
      throw new NotFoundException(`Le pronostic avec l'ID "${id}" n'existe pas`);
    }
    return pronostic;
  }

  @Patch(":id")
  @ApiOperation({
    summary: "Modifier un pronostic",
    description:
      "Modifie un pronostic existant. Impossible si le pronostic est verrouillé, évalué ou annulé.",
  })
  @ApiParam({ name: "id", description: "ID du pronostic" })
  @ApiResponse({ status: 200, description: "Pronostic modifié" })
  @ApiResponse({ status: 400, description: "Données invalides" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 404, description: "Pronostic non trouvé" })
  @ApiResponse({ status: 409, description: "Conflict (pronostic verrouillé, match terminé)" })
  async update(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdatePronosticInputSchema)) input: UpdatePronosticInput,
  ): Promise<Pronostic> {
    return this.pronosticService.updatePronostic(id, input);
  }

  @Post(":id/lock")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Verrouiller un pronostic",
    description:
      "Verrouille un pronostic pour l'empêcher d'être modifié. Peut être appelé par l'administrateur.",
  })
  @ApiParam({ name: "id", description: "ID du pronostic" })
  @ApiResponse({ status: 200, description: "Pronostic verrouillé" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 404, description: "Pronostic non trouvé" })
  @ApiResponse({ status: 409, description: "Conflict (pronostic non soumis)" })
  async lock(@Param("id") id: string): Promise<Pronostic> {
    return this.pronosticService.lockPronostic(id);
  }

  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Annuler un pronostic",
    description: "Annule un pronostic.",
  })
  @ApiParam({ name: "id", description: "ID du pronostic" })
  @ApiResponse({ status: 200, description: "Pronostic annulé" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 404, description: "Pronostic non trouvé" })
  async cancel(@Param("id") id: string): Promise<Pronostic> {
    return this.pronosticService.cancelPronostic(id);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Supprimer un pronostic",
    description: "Supprime un pronostic.",
  })
  @ApiParam({ name: "id", description: "ID du pronostic" })
  @ApiResponse({ status: 204, description: "Pronostic supprimé" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 404, description: "Pronostic non trouvé" })
  async remove(@Param("id") id: string): Promise<void> {
    await this.pronosticService.deletePronostic(id);
  }
}
