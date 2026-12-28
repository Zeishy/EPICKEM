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
} from "@nestjs/common";
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { StatistiqueDefinition } from "@prisma/client";
import { Public, Roles } from "../auth/decorators/index.js";
import { ZodValidationPipe } from "../common/pipes/index.js";
import { StatistiqueService } from "./statistique.service.js";
import {
  CreateStatistiqueInputSchema,
  UpdateStatistiqueInputSchema,
  type CreateStatistiqueInput,
  type UpdateStatistiqueInput,
} from "./jeu.schemas.js";

@ApiTags("jeux")
@Controller("jeux/:jeuId/statistiques")
export class StatistiqueController {
  constructor(private readonly statistiqueService: StatistiqueService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: "Lister les statistiques d'un jeu",
    description: "Les statistiques relevées à chaque manche, dans l'ordre de déclaration.",
  })
  @ApiParam({ name: "jeuId", description: "ID du jeu" })
  @ApiResponse({ status: 200, description: "Liste des statistiques", isArray: true })
  @ApiResponse({ status: 404, description: "Jeu non trouvé" })
  async list(@Param("jeuId") jeuId: string): Promise<StatistiqueDefinition[]> {
    return this.statistiqueService.listStatistiques(jeuId);
  }

  @Post()
  @Roles("ADMIN")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Déclarer une statistique sur un jeu",
    description:
      "Admin uniquement. Types : LISTE (choix configurables, `options` obligatoire), ENTIER, BOOLEEN, JOUEUR (ex. MVP).",
  })
  @ApiParam({ name: "jeuId", description: "ID du jeu" })
  @ApiResponse({ status: 201, description: "Statistique créée" })
  @ApiResponse({ status: 400, description: "Données invalides" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Jeu non trouvé" })
  @ApiResponse({ status: 409, description: "La clé existe déjà sur ce jeu" })
  async create(
    @Param("jeuId") jeuId: string,
    @Body(new ZodValidationPipe(CreateStatistiqueInputSchema)) input: CreateStatistiqueInput,
  ): Promise<StatistiqueDefinition> {
    return this.statistiqueService.createStatistique(jeuId, input);
  }

  @Patch(":id")
  @Roles("ADMIN")
  @ApiOperation({
    summary: "Modifier une statistique",
    description:
      "Admin uniquement. Seuls `libelle` et `options` (type LISTE) se modifient : le type et la clé sont immuables, une tentative est refusée (400).",
  })
  @ApiParam({ name: "jeuId", description: "ID du jeu" })
  @ApiParam({ name: "id", description: "ID de la statistique" })
  @ApiResponse({ status: 200, description: "Statistique modifiée" })
  @ApiResponse({ status: 400, description: "Données invalides" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Statistique non trouvée sur ce jeu" })
  async update(
    @Param("jeuId") jeuId: string,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateStatistiqueInputSchema)) input: UpdateStatistiqueInput,
  ): Promise<StatistiqueDefinition> {
    return this.statistiqueService.updateStatistique(jeuId, id, input);
  }

  @Delete(":id")
  @Roles("ADMIN")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Supprimer une statistique",
    description: "Admin uniquement. Refusé si la statistique a déjà été relevée dans une manche.",
  })
  @ApiParam({ name: "jeuId", description: "ID du jeu" })
  @ApiParam({ name: "id", description: "ID de la statistique" })
  @ApiResponse({ status: 204, description: "Statistique supprimée" })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Statistique non trouvée sur ce jeu" })
  @ApiResponse({ status: 409, description: "La statistique a déjà été relevée" })
  async remove(@Param("jeuId") jeuId: string, @Param("id") id: string): Promise<void> {
    await this.statistiqueService.deleteStatistique(jeuId, id);
  }
}
