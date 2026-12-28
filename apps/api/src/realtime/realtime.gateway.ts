import {
  WebSocketGateway,
  WebSocketServer,
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
} from "@nestjs/websockets";
import type { OnGatewayConnection, OnGatewayDisconnect } from "@nestjs/websockets";
import { Server, Socket } from "socket.io";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { JwtPayload } from "./auth.types.js";

interface DomainEvent {
  tournoiId?: string;
  matchId?: string;
  etapeId?: string;
  groupeId?: string;
  [key: string]: unknown;
}

@WebSocketGateway({
  namespace: "realtime",
  cors: {
    origin: "*",
    credentials: true,
  },
})
@Injectable()
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(RealtimeGateway.name);

  handleConnection(client: Socket): void {
    const user = this.extractUserFromSocket(client);
    if (user) {
      void client.join(`user:${user.sub}`);
      this.logger.debug(`Client ${client.id} connected (user: ${user.sub})`);
    } else {
      this.logger.debug(`Client ${client.id} connected (unauthenticated)`);
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.debug(`Client ${client.id} disconnected`);
  }

  @SubscribeMessage("subscribe:tournoi")
  subscribeTournoi(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { tournoiId: string },
  ): void {
    void client.join(`tournoi:${data.tournoiId}`);
    this.logger.debug(`Client ${client.id} subscribed to tournoi ${data.tournoiId}`);
  }

  @SubscribeMessage("unsubscribe:tournoi")
  unsubscribeTournoi(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { tournoiId: string },
  ): void {
    void client.leave(`tournoi:${data.tournoiId}`);
    this.logger.debug(`Client ${client.id} unsubscribed from tournoi ${data.tournoiId}`);
  }

  @SubscribeMessage("subscribe:match")
  subscribeMatch(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { matchId: string },
  ): void {
    void client.join(`match:${data.matchId}`);
    this.logger.debug(`Client ${client.id} subscribed to match ${data.matchId}`);
  }

  @SubscribeMessage("unsubscribe:match")
  unsubscribeMatch(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { matchId: string },
  ): void {
    void client.leave(`match:${data.matchId}`);
    this.logger.debug(`Client ${client.id} unsubscribed from match ${data.matchId}`);
  }

  @SubscribeMessage("subscribe:groupe")
  subscribeGroupe(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { groupeId: string },
  ): void {
    void client.join(`groupe:${data.groupeId}`);
    this.logger.debug(`Client ${client.id} subscribed to groupe ${data.groupeId}`);
  }

  @SubscribeMessage("unsubscribe:groupe")
  unsubscribeGroupe(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { groupeId: string },
  ): void {
    void client.leave(`groupe:${data.groupeId}`);
    this.logger.debug(`Client ${client.id} unsubscribed from groupe ${data.groupeId}`);
  }

  // Domain events - Tournoi
  @OnEvent("tournoi.created")
  emitTournoiCreated(data: DomainEvent): void {
    this.server.emit("tournoi:created", data);
  }

  @OnEvent("tournoi.started")
  emitTournoiStarted(data: DomainEvent): void {
    if (data.tournoiId) {
      this.server.to(`tournoi:${data.tournoiId}`).emit("tournoi:started", data);
    }
  }

  @OnEvent("tournoi.completed")
  emitTournoiCompleted(data: DomainEvent): void {
    if (data.tournoiId) {
      this.server.to(`tournoi:${data.tournoiId}`).emit("tournoi:completed", data);
    }
  }

  // Domain events - Match
  @OnEvent("match.started")
  emitMatchStarted(data: DomainEvent): void {
    if (data.matchId) {
      this.server.to(`match:${data.matchId}`).emit("match:started", data);
    }
    if (data.etapeId && data.tournoiId) {
      this.server.to(`tournoi:${data.tournoiId}`).emit("match:started", data);
    }
  }

  @OnEvent("match.completed")
  emitMatchCompleted(data: DomainEvent): void {
    if (data.matchId) {
      this.server.to(`match:${data.matchId}`).emit("match:completed", data);
    }
    if (data.tournoiId) {
      this.server.to(`tournoi:${data.tournoiId}`).emit("match:completed", data);
    }
  }

  @OnEvent("match.result_recorded")
  emitMatchResultRecorded(data: DomainEvent): void {
    if (data.matchId) {
      this.server.to(`match:${data.matchId}`).emit("match:result_recorded", data);
    }
    if (data.tournoiId) {
      this.server.to(`tournoi:${data.tournoiId}`).emit("match:result_recorded", data);
    }
  }

  // Domain events - Pronostic
  @OnEvent("pronostic.created")
  emitPronosticCreated(data: DomainEvent): void {
    if (data.matchId) {
      this.server.to(`match:${data.matchId}`).emit("pronostic:created", data);
    }
  }

  @OnEvent("pronostic.locked")
  emitPronosticLocked(data: DomainEvent): void {
    if (data.matchId) {
      this.server.to(`match:${data.matchId}`).emit("pronostic:locked", data);
    }
  }

  @OnEvent("pronostic.scored")
  emitPronosticScored(data: DomainEvent): void {
    if (data.matchId) {
      this.server.to(`match:${data.matchId}`).emit("pronostic:scored", data);
    }
  }

  private extractUserFromSocket(client: Socket): JwtPayload | null {
    const auth = client.handshake.auth as Record<string, unknown> | undefined;
    if (auth && typeof auth === "object" && "user" in auth) {
      return auth.user as JwtPayload;
    }
    return null;
  }
}
