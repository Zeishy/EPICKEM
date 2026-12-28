import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Etape } from "@prisma/client";
import type { Request as ExpressRequest } from "express";
import { Public, Roles } from "../auth/decorators/index.js";
import type { AuthUser } from "../auth/auth.types.js";
import { ZodValidationPipe } from "../common/pipes/index.js";
import { EtapeService, type VerificationEtapes } from "./etape.service.js";
import {
  CreateEtapeInputSchema,
  ReorderEtapesInputSchema,
  UpdateEtapeInputSchema,
  VerificationQuerySchema,
  type CreateEtapeInput,
  type ReorderEtapesInput,
  type UpdateEtapeInput,
  type VerificationQuery,
} from "./etape.schemas.js";

@ApiTags("etapes")
@Controller("tournois/:tournoiId/etapes")
export class EtapeController {
  constructor(private readonly etapeService: EtapeService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: "Lister les étapes d'un tournoi",
    description:
      "Dans l'ordre de jeu. Un tournoi sur invitation n'est visible que de son administrateur.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiResponse({ status: 200, description: "Étapes du tournoi", isArray: true })
  @ApiResponse({ status: 404, description: "Tournoi non trouvé (ou privé et non autorisé)" })
  async list(@Param("tournoiId") tournoiId: string, @Req() req: ExpressRequest): Promise<Etape[]> {
    const utilisateur = req.user as AuthUser | undefined;
    return this.etapeService.listEtapes(tournoiId, utilisateur);
  }

  // `verification` et `ordre` sont des routes fixes : elles doivent rester avant `:id`.
  @Get("verification")
  @Roles("ADMIN")
  @ApiOperation({
    summary: "Vérifier que les étapes sont prêtes à être lancées",
    description:
      "Admin uniquement. Liste les problèmes de cohérence, classés par gravité. Avec `participants`, vérifie aussi que chaque étape reçoit assez de monde et que les qualifiés ne dépassent pas les participants.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiQuery({
    name: "participants",
    required: false,
    description: "Nombre de participants à l'entrée de la première étape",
  })
  @ApiResponse({ status: 200, description: "`{ pret, problemes }`" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Tournoi non trouvé" })
  async verifier(
    @Param("tournoiId") tournoiId: string,
    @Query(new ZodValidationPipe(VerificationQuerySchema)) query: VerificationQuery,
  ): Promise<VerificationEtapes> {
    return this.etapeService.verifier(tournoiId, query.participants);
  }

  @Post()
  @Roles("ADMIN")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Ajouter une étape",
    description:
      "Admin uniquement, tant que le tournoi n'est pas lancé. `config` dépend du `format` ; les valeurs par défaut sont appliquées. Placée en dernier, ou à `ordre` (les suivantes sont décalées).",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiResponse({ status: 201, description: "Étape créée" })
  @ApiResponse({ status: 400, description: "Données invalides ou enchaînement incohérent" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Tournoi non trouvé" })
  @ApiResponse({ status: 409, description: "Le tournoi est lancé" })
  async create(
    @Param("tournoiId") tournoiId: string,
    @Body(new ZodValidationPipe(CreateEtapeInputSchema)) input: CreateEtapeInput,
  ): Promise<Etape> {
    return this.etapeService.createEtape(tournoiId, input);
  }

  @Put("ordre")
  @Roles("ADMIN")
  @ApiOperation({
    summary: "Réordonner les étapes",
    description:
      "Admin uniquement, tant que le tournoi n'est pas lancé. `ordre` liste tous les identifiants d'étape du tournoi, chacun une fois, dans le nouvel ordre.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiResponse({ status: 200, description: "Étapes dans leur nouvel ordre", isArray: true })
  @ApiResponse({ status: 400, description: "Liste incomplète ou enchaînement incohérent" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 409, description: "Le tournoi est lancé" })
  async reorder(
    @Param("tournoiId") tournoiId: string,
    @Body(new ZodValidationPipe(ReorderEtapesInputSchema)) input: ReorderEtapesInput,
  ): Promise<Etape[]> {
    return this.etapeService.reorderEtapes(tournoiId, input.ordre);
  }

  @Patch(":id")
  @Roles("ADMIN")
  @ApiOperation({
    summary: "Modifier une étape",
    description:
      "Admin uniquement, tant que le tournoi n'est pas lancé. `config` remplace la configuration en entier ; changer de `format` exige de la fournir.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiParam({ name: "id", description: "ID de l'étape" })
  @ApiResponse({ status: 200, description: "Étape modifiée" })
  @ApiResponse({ status: 400, description: "Données invalides ou enchaînement incohérent" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Étape non trouvée dans ce tournoi" })
  @ApiResponse({ status: 409, description: "Le tournoi est lancé" })
  async update(
    @Param("tournoiId") tournoiId: string,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateEtapeInputSchema)) input: UpdateEtapeInput,
  ): Promise<Etape> {
    return this.etapeService.updateEtape(tournoiId, id, input);
  }

  @Delete(":id")
  @Roles("ADMIN")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Supprimer une étape",
    description:
      "Admin uniquement, tant que le tournoi n'est pas lancé. Les étapes suivantes remontent d'un rang.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiParam({ name: "id", description: "ID de l'étape" })
  @ApiResponse({ status: 204, description: "Étape supprimée" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Étape non trouvée dans ce tournoi" })
  @ApiResponse({ status: 409, description: "Le tournoi est lancé" })
  async remove(@Param("tournoiId") tournoiId: string, @Param("id") id: string): Promise<void> {
    await this.etapeService.deleteEtape(tournoiId, id);
  }
}
