import { Module } from "@nestjs/common";
import { TournoiModule } from "../tournoi/index.js";
import { ResultatController } from "./resultat.controller.js";
import { ResultatService } from "./resultat.service.js";

// Le bus d'événements est global (`DomainEventsModule`) : il n'a pas à être importé ici.
@Module({
  imports: [TournoiModule],
  providers: [ResultatService],
  controllers: [ResultatController],
  exports: [ResultatService],
})
export class ResultatModule {}
