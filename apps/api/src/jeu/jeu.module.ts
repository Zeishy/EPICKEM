import { Module } from "@nestjs/common";
import { JeuController } from "./jeu.controller.js";
import { JeuService } from "./jeu.service.js";
import { StatistiqueController } from "./statistique.controller.js";
import { StatistiqueService } from "./statistique.service.js";

@Module({
  providers: [JeuService, StatistiqueService],
  // JeuController d'abord : `GET /jeux/by-slug/statistiques` (un jeu dont le slug serait
  // « statistiques ») doit atteindre `by-slug/:slug`, pas `:jeuId/statistiques`.
  controllers: [JeuController, StatistiqueController],
  exports: [JeuService, StatistiqueService],
})
export class JeuModule {}
