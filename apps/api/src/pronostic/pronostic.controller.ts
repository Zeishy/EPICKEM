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
  Req,
} from "@nestjs/common";
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Public, Roles } from "../auth/decorators/index.js";
import type { Request as ExpressRequest } from "express";
import type { AuthUser } from "../auth/auth.types.js";
import { ZodValidationPipe } from "../common/pipes/index.js";
import { PronosticService, type PronosticAvecPrediction } from "./pronostic.service.js";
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
    description:
      "Crée le pronostic de l'utilisateur connecté sur un match qui n'a pas commencé : le vainqueur et, s'il le souhaite, le score exact en manches.",
  })
  @ApiResponse({ status: 201, description: "Pronostic créé" })
  @ApiResponse({ status: 400, description: "Données invalides" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 404, description: "Match non trouvé (ou tournoi privé)" })
  @ApiResponse({
    status: 409,
    description:
      "Match commencé ou clos, participants pas encore connus, mode de pronostic sans match par match, ou pronostic déjà existant",
  })
  async create(
    @Body(new ZodValidationPipe(CreatePronosticInputSchema)) input: CreatePronosticInput,
    @Req() req: ExpressRequest,
  ): Promise<PronosticAvecPrediction> {
    return this.pronosticService.createPronostic(input, req.user as AuthUser);
  }

  @Get()
  @Public()
  @ApiOperation({
    summary: "Lister les pronostics",
    description:
      "Liste paginée des pronostics. Avant le début d'un match, chacun ne voit que ses propres pronostics ; ceux des autres apparaissent ensuite. L'admin voit tout.",
  })
  @ApiResponse({ status: 200, description: "Liste des pronostics", isArray: true })
  @ApiResponse({ status: 400, description: "Paramètres de requête invalides" })
  async list(
    @Query(new ZodValidationPipe(PronosticListQuerySchema)) query: PronosticListQuery,
    @Req() req: ExpressRequest,
  ): Promise<PronosticAvecPrediction[]> {
    return this.pronosticService.listPronostics(query, req.user as AuthUser | undefined);
  }

  @Get("match/:matchId")
  @Public()
  @ApiOperation({
    summary: "Lister les pronostics sur un match",
    description:
      "Liste paginée des pronostics sur un match. Avant le début d'un match, chacun ne voit que ses propres pronostics ; ceux des autres apparaissent ensuite. L'admin voit tout.",
  })
  @ApiParam({ name: "matchId", description: "ID du match" })
  @ApiResponse({ status: 200, description: "Pronostics du match", isArray: true })
  @ApiResponse({ status: 404, description: "Match non trouvé" })
  async listForMatch(
    @Param("matchId") matchId: string,
    @Query(new ZodValidationPipe(PronosticListQuerySchema)) query: PronosticListQuery,
    @Req() req: ExpressRequest,
  ): Promise<PronosticAvecPrediction[]> {
    return this.pronosticService.listPronosticsForMatch(
      matchId,
      query,
      req.user as AuthUser | undefined,
    );
  }

  @Get("utilisateur/:utilisateurId")
  @Public()
  @ApiOperation({
    summary: "Lister les pronostics d'un utilisateur",
    description:
      "Liste paginée des pronostics d'un utilisateur. Avant le début d'un match, chacun ne voit que ses propres pronostics ; ceux des autres apparaissent ensuite. L'admin voit tout.",
  })
  @ApiParam({ name: "utilisateurId", description: "ID de l'utilisateur" })
  @ApiResponse({ status: 200, description: "Pronostics de l'utilisateur", isArray: true })
  @ApiResponse({ status: 404, description: "Utilisateur non trouvé" })
  async listForUtilisateur(
    @Param("utilisateurId") utilisateurId: string,
    @Query(new ZodValidationPipe(PronosticListQuerySchema)) query: PronosticListQuery,
    @Req() req: ExpressRequest,
  ): Promise<PronosticAvecPrediction[]> {
    return this.pronosticService.listPronosticsForUtilisateur(
      utilisateurId,
      query,
      req.user as AuthUser | undefined,
    );
  }

  @Get(":id")
  @Public()
  @ApiOperation({
    summary: "Récupérer un pronostic par son ID",
  })
  @ApiParam({ name: "id", description: "ID du pronostic" })
  @ApiResponse({ status: 200, description: "Pronostic trouvé" })
  @ApiResponse({ status: 404, description: "Pronostic non trouvé" })
  async getById(
    @Param("id") id: string,
    @Req() req: ExpressRequest,
  ): Promise<PronosticAvecPrediction> {
    const pronostic = await this.pronosticService.getPronostic(
      id,
      req.user as AuthUser | undefined,
    );
    if (!pronostic) {
      throw new NotFoundException(`Le pronostic avec l'ID "${id}" n'existe pas`);
    }
    return pronostic;
  }

  @Patch(":id")
  @ApiOperation({
    summary: "Modifier un pronostic",
    description:
      "Modifie son propre pronostic (ou n'importe lequel pour un admin), tant que le match n'a pas commencé. Un champ absent garde sa valeur ; `score: null` retire le score.",
  })
  @ApiParam({ name: "id", description: "ID du pronostic" })
  @ApiResponse({ status: 200, description: "Pronostic modifié" })
  @ApiResponse({ status: 400, description: "Données invalides" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 403, description: "Le pronostic appartient à un autre utilisateur" })
  @ApiResponse({ status: 404, description: "Pronostic non trouvé" })
  @ApiResponse({
    status: 409,
    description: "Pronostic verrouillé, évalué ou annulé, ou match commencé",
  })
  async update(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdatePronosticInputSchema)) input: UpdatePronosticInput,
    @Req() req: ExpressRequest,
  ): Promise<PronosticAvecPrediction> {
    return this.pronosticService.updatePronostic(id, input, req.user as AuthUser);
  }

  @Post(":id/lock")
  @Roles("ADMIN")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Verrouiller un pronostic",
    description: "Verrouille un pronostic pour l'empêcher d'être modifié. Admin uniquement.",
  })
  @ApiParam({ name: "id", description: "ID du pronostic" })
  @ApiResponse({ status: 200, description: "Pronostic verrouillé" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Pronostic non trouvé" })
  @ApiResponse({ status: 409, description: "Le pronostic n'est pas au statut SUBMITTED" })
  async lock(@Param("id") id: string): Promise<PronosticAvecPrediction> {
    return this.pronosticService.lockPronostic(id);
  }

  @Post(":id/cancel")
  @Roles("ADMIN")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Annuler un pronostic",
    description:
      "Annule un pronostic soumis, ou verrouillé si le match est annulé, forfait ou disqualifié. Admin uniquement.",
  })
  @ApiParam({ name: "id", description: "ID du pronostic" })
  @ApiResponse({ status: 200, description: "Pronostic annulé" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Pronostic non trouvé" })
  @ApiResponse({ status: 409, description: "Statut incompatible avec une annulation" })
  async cancel(@Param("id") id: string): Promise<PronosticAvecPrediction> {
    return this.pronosticService.cancelPronostic(id);
  }

  @Delete(":id")
  @Roles("ADMIN")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Supprimer un pronostic",
    description: "Supprime un pronostic soumis ou annulé. Admin uniquement.",
  })
  @ApiParam({ name: "id", description: "ID du pronostic" })
  @ApiResponse({ status: 204, description: "Pronostic supprimé" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Pronostic non trouvé" })
  @ApiResponse({ status: 409, description: "Pronostic verrouillé ou évalué" })
  async remove(@Param("id") id: string): Promise<void> {
    await this.pronosticService.deletePronostic(id);
  }
}
