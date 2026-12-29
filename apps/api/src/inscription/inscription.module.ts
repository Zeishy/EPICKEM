import { Module } from "@nestjs/common";
import { TournoiModule } from "../tournoi/index.js";
import { InscriptionController } from "./inscription.controller.js";
import { InscriptionService } from "./inscription.service.js";

// À importer après `TournoiModule` dans `AppModule` : `GET /tournois/by-slug/inscriptions` (un
// tournoi dont le slug serait « inscriptions ») doit atteindre `by-slug/:slug`.
@Module({
  imports: [TournoiModule],
  providers: [InscriptionService],
  controllers: [InscriptionController],
  exports: [InscriptionService],
})
export class InscriptionModule {}
