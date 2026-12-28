import { Body, Controller, HttpCode, HttpStatus, Param, Post } from "@nestjs/common";
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Roles } from "../../auth/decorators/index.js";
import { ZodValidationPipe } from "../../common/pipes/index.js";
import { LancementService, type EtapeLancee } from "./lancement.service.js";
import { LancerEtapeInputSchema, type LancerEtapeInput } from "./lancement.schemas.js";

@ApiTags("etapes")
@Controller("tournois/:tournoiId/etapes")
export class LancementController {
  constructor(private readonly lancementService: LancementService) {}

  @Post(":id/lancer")
  @Roles("ADMIN")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Lancer une étape",
    description:
      "Admin uniquement. Sème les participants confirmés, génère l'arbre, les poules, la ronde ou les lobbies avec le moteur, et crée les matchs. Seule la première étape se lance. Le corps dépend du seeding de l'étape : `ordre` (manuel) ou `valeurs` (par classement) ; rien pour un seeding aléatoire.",
  })
  @ApiParam({ name: "tournoiId", description: "ID du tournoi" })
  @ApiParam({ name: "id", description: "ID de l'étape" })
  @ApiResponse({ status: 200, description: "Étape lancée : `{ etape, participants, matchs }`" })
  @ApiResponse({
    status: 400,
    description: "Seeding invalide (ordre ou valeurs manquants, inconnus…)",
  })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Tournoi ou étape non trouvé" })
  @ApiResponse({
    status: 409,
    description:
      "Étape déjà lancée, pas la première, demandes d'inscription en attente, ou enchaînement pas prêt",
  })
  async lancer(
    @Param("tournoiId") tournoiId: string,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(LancerEtapeInputSchema)) input: LancerEtapeInput,
  ): Promise<EtapeLancee> {
    return this.lancementService.lancer(tournoiId, id, input);
  }
}
