import { Module } from "@nestjs/common";
import { TournoiService } from "./tournoi.service.js";
import { TournoiController } from "./tournoi.controller.js";

@Module({
  providers: [TournoiService],
  controllers: [TournoiController],
  exports: [TournoiService],
})
export class TournoiModule {}
