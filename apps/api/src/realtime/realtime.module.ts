import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { TournoiModule } from "../tournoi/index.js";
import { RealtimeGateway } from "./realtime.gateway.js";

@Module({
  imports: [AuthModule, TournoiModule],
  providers: [RealtimeGateway],
})
export class RealtimeModule {}
