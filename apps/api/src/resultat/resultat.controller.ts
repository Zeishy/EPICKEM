import { Body, Controller, Get, Param, Put, Req } from "@nestjs/common";
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Request as ExpressRequest } from "express";
import { Public, Roles } from "../auth/decorators/index.js";
import type { AuthUser } from "../auth/auth.types.js";
import { ZodValidationPipe } from "../common/pipes/index.js";
import { ResultatService, type MancheSaisie, type MatchDetail } from "./resultat.service.js";
import {
  NumeroMancheSchema,
  SaisirMancheInputSchema,
  type SaisirMancheInput,
} from "./resultat.schemas.js";

@ApiTags("resultats")
@Controller("matchs")
export class ResultatController {
  constructor(private readonly resultatService: ResultatService) {}

  @Public()
  @Get(":matchId")
  @ApiOperation({
    summary: "Un match, avec ses participants et ses manches",
    description:
      "Les manches dans leur dernière version. Un match d'un tournoi sur invitation n'est visible que de l'admin.",
  })
  @ApiParam({ name: "matchId", description: "ID du match" })
  @ApiResponse({ status: 200, description: "Le match" })
  @ApiResponse({ status: 404, description: "Match non trouvé (ou tournoi privé et non autorisé)" })
  async getMatch(
    @Param("matchId") matchId: string,
    @Req() req: ExpressRequest,
  ): Promise<MatchDetail> {
    return this.resultatService.getMatch(matchId, req.user as AuthUser | undefined);
  }

  @Put(":matchId/manches/:numero")
  @Roles("ADMIN")
  @ApiOperation({
    summary: "Saisir ou corriger une manche",
    description:
      "Admin uniquement. Saisit la manche `numero` du match : la place (ou le score) de chaque participant, et les statistiques du jeu. Une manche qui existe déjà est corrigée : `raison` est alors obligatoire, et la version précédente est conservée. Fait avancer l'étape : dans un arbre, le vainqueur rejoint le match suivant.",
  })
  @ApiParam({ name: "matchId", description: "ID du match" })
  @ApiParam({ name: "numero", description: "Numéro de la manche, à partir de 1" })
  @ApiResponse({ status: 200, description: "Manche enregistrée, et où en est le match" })
  @ApiResponse({
    status: 400,
    description: "Saisie invalide (places incohérentes, statistique inconnue, raison manquante…)",
  })
  @ApiResponse({ status: 403, description: "Accès refusé (non admin)" })
  @ApiResponse({ status: 404, description: "Match non trouvé" })
  @ApiResponse({
    status: 409,
    description:
      "Étape pas en cours, participants pas encore connus, match déjà décidé, ou correction qui contredit la suite de l'arbre",
  })
  async saisir(
    @Param("matchId") matchId: string,
    @Param("numero", new ZodValidationPipe(NumeroMancheSchema)) numero: number,
    @Body(new ZodValidationPipe(SaisirMancheInputSchema)) input: SaisirMancheInput,
    @Req() req: ExpressRequest,
  ): Promise<MancheSaisie> {
    return this.resultatService.saisirManche(matchId, numero, input, req.user as AuthUser);
  }
}
