import { Module } from "@nestjs/common";
import { PronosticController } from "./pronostic.controller.js";
import { PronosticService } from "./pronostic.service.js";

@Module({
  controllers: [PronosticController],
  providers: [PronosticService],
  exports: [PronosticService],
})
export class PronosticModule {}
