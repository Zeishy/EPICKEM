import { Module } from "@nestjs/common";
import { TournoiModule } from "../tournoi/index.js";
import { EtapeController } from "./etape.controller.js";
import { EtapeService } from "./etape.service.js";

// À importer après `TournoiModule` dans `AppModule` : `GET /tournois/by-slug/etapes` (un tournoi
// dont le slug serait « etapes ») doit atteindre `by-slug/:slug`, pas `:tournoiId/etapes`.
@Module({
  imports: [TournoiModule],
  providers: [EtapeService],
  controllers: [EtapeController],
  exports: [EtapeService],
})
export class EtapeModule {}
