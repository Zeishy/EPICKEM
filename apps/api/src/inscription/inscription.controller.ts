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
  Query,
  Req,
} from "@nestjs/common";
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Request as ExpressRequest } from "express";
import { Public, Roles } from "../auth/decorators/index.js";
import type { AuthUser } from "../auth/auth.types.js";
import { ZodValidationPipe } from "../common/pipes/index.js";
import {
  InscriptionService,
  type InscriptionAvecJoueur,
  type InscriptionPublique,
  type MonInscription,
} from "./inscription.service.js";
import {
  CreateInscriptionAdminInputSchema,
  CreateInscriptionInputSchema,
  DecisionInscriptionInputSchema,
  InscriptionListQuerySchema,
  type CreateInscriptionAdminInput,
  type CreateInscriptionInput,
  type DecisionInscriptionInput,
  type InscriptionListQuery,
} from "./inscription.schemas.js";

@ApiTags("inscriptions")
@Controller("tournois/:tournoiId/inscriptions")
export class InscriptionController {
  constructor(private readonly inscriptionService: InscriptionService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: "Lister les participants d'un tournoi",
    description:
      "Un visiteur ne voit que les participants confirmés, sans leurs réponses personnalisées. L'admin voit toutes les inscriptions (demandes en attente, liste d'attente…) et peut filtrer par `statut`.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiResponse({ status: 200, description: "Inscriptions, dans l'ordre d'arrivée", isArray: true })
  @ApiResponse({ status: 404, description: "Tournoi non trouvé (ou privé et non autorisé)" })
  async list(
    @Param("tournoiId") tournoiId: string,
    @Query(new ZodValidationPipe(InscriptionListQuerySchema)) query: InscriptionListQuery,
    @Req() req: ExpressRequest,
  ): Promise<InscriptionAvecJoueur[] | InscriptionPublique[]> {
    return this.inscriptionService.listInscriptions(
      tournoiId,
      query,
      req.user as AuthUser | undefined,
    );
  }

  // `me` et `admin` sont des routes fixes : elles doivent rester avant `:id`.
  @Get("me")
  @ApiOperation({
    summary: "Mon inscription à ce tournoi",
    description: "Avec mon rang dans la liste d'attente si je suis en attente d'une place.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiResponse({ status: 200, description: "Mon inscription" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 404, description: "Tournoi non trouvé, ou je n'y suis pas inscrit" })
  async getMine(
    @Param("tournoiId") tournoiId: string,
    @Req() req: ExpressRequest,
  ): Promise<MonInscription> {
    return this.inscriptionService.getMonInscription(tournoiId, req.user as AuthUser);
  }

  @Delete("me")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Me désinscrire",
    description:
      "Libère ma place, et le premier de la liste d'attente la prend. Refusé une fois le tournoi lancé.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiResponse({ status: 204, description: "Désinscrit" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 404, description: "Je ne suis pas inscrit à ce tournoi" })
  @ApiResponse({ status: 409, description: "Le tournoi est lancé" })
  async withdraw(@Param("tournoiId") tournoiId: string, @Req() req: ExpressRequest): Promise<void> {
    await this.inscriptionService.seDesinscrire(tournoiId, req.user as AuthUser);
  }

  @Post("admin")
  @Roles("ADMIN")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Inscrire un participant (admin)",
    description:
      "Inscrit un participant, confirmé d'office, quel que soit le mode d'inscription. Désigné par `utilisateurId` (un compte) ou par `pseudo` (un joueur sans compte, pour le présentiel). Les champs obligatoires ne sont pas exigés. Refusé (409) si le tournoi est complet ou lancé.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiResponse({ status: 201, description: "Participant inscrit" })
  @ApiResponse({ status: 400, description: "Données invalides" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Tournoi ou compte non trouvé" })
  @ApiResponse({ status: 409, description: "Déjà inscrit, tournoi complet, lancé ou par équipes" })
  async registerByAdmin(
    @Param("tournoiId") tournoiId: string,
    @Body(new ZodValidationPipe(CreateInscriptionAdminInputSchema))
    input: CreateInscriptionAdminInput,
  ): Promise<InscriptionAvecJoueur> {
    return this.inscriptionService.inscrireParAdmin(tournoiId, input);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "M'inscrire à un tournoi",
    description:
      "Selon le tournoi : confirmée tout de suite s'il reste une place, en liste d'attente s'il est complet, en attente de validation de l'admin en mode `VALIDATION`. Refusée en mode `ADMIN`.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiResponse({ status: 201, description: "Inscription créée (voir `statut`)" })
  @ApiResponse({ status: 400, description: "Champs personnalisés invalides" })
  @ApiResponse({ status: 401, description: "Non authentifié" })
  @ApiResponse({ status: 403, description: "Inscriptions gérées par l'organisateur" })
  @ApiResponse({ status: 404, description: "Tournoi non trouvé (ou privé et non autorisé)" })
  @ApiResponse({
    status: 409,
    description: "Déjà inscrit, refusé, non ouvert, clos ou par équipes",
  })
  async register(
    @Param("tournoiId") tournoiId: string,
    @Body(new ZodValidationPipe(CreateInscriptionInputSchema)) input: CreateInscriptionInput,
    @Req() req: ExpressRequest,
  ): Promise<InscriptionAvecJoueur> {
    return this.inscriptionService.inscrire(tournoiId, req.user as AuthUser, input);
  }

  @Patch(":id")
  @Roles("ADMIN")
  @ApiOperation({
    summary: "Accepter ou refuser une inscription (admin)",
    description:
      "`CONFIRMED` accepte une demande en attente (liste d'attente si le tournoi est complet). `REJECTED` refuse, ou retire un participant et libère sa place.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiParam({ name: "id", description: "ID de l'inscription" })
  @ApiResponse({ status: 200, description: "Inscription mise à jour" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Inscription non trouvée dans ce tournoi" })
  @ApiResponse({ status: 409, description: "Transition impossible, ou tournoi lancé" })
  async decide(
    @Param("tournoiId") tournoiId: string,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(DecisionInscriptionInputSchema)) input: DecisionInscriptionInput,
  ): Promise<InscriptionAvecJoueur> {
    return this.inscriptionService.decider(tournoiId, id, input.statut);
  }
}
