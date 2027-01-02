import { Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { JwtService } from "@nestjs/jwt";
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import type { OnGatewayConnection, OnGatewayInit } from "@nestjs/websockets";
import {
  REALTIME_COMMANDS,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  REALTIME_UNAUTHORIZED,
  RealtimeTopicSchema,
  type MatchResultRecordedMessage,
  type RealtimeTopic,
  type SubscriptionAck,
} from "@epickem/shared";
import type { DefaultEventsMap, Namespace, Socket } from "socket.io";
import { Public } from "../auth/decorators/index.js";
import type { AuthUser, JwtPayload } from "../auth/auth.types.js";
import { DOMAIN_EVENTS, type MatchResultRecorded } from "../common/events/index.js";
import { PrismaService } from "../common/prisma/index.js";
import { TournoiService } from "../tournoi/index.js";

/** Posé par le serveur à la connexion ; `undefined` pour un visiteur anonyme. */
interface SocketData {
  utilisateur?: AuthUser;
}

type RealtimeSocket = Socket<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, SocketData>;

const roomOf = ({ type, id }: RealtimeTopic): string => `${type}:${id}`;

/**
 * Diffuse les événements de domaine aux clients connectés (#40, abonné de l'ADR-004).
 *
 * `@Public()` : un visiteur suit les tournois publics sans compte, comme par l'API. L'identité est
 * vérifiée à la connexion, et l'accès à un sujet à chaque abonnement.
 */
@Public()
@WebSocketGateway({ namespace: REALTIME_NAMESPACE })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer()
  private readonly server!: Namespace;

  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly tournoiService: TournoiService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * L'identité vient du jeton signé, jamais d'un champ rempli par le client. Sans jeton, le client
   * est anonyme ; un jeton invalide ou expiré est refusé, pour que le client sache le renouveler.
   */
  afterInit(server: Namespace): void {
    server.use((socket: RealtimeSocket, next) => {
      const token: unknown = socket.handshake.auth.token;
      if (token === undefined || token === null) return next();
      try {
        if (typeof token !== "string") throw new Error("jeton mal formé");
        const { sub, email, pseudo, role } = this.jwtService.verify<JwtPayload>(token);
        socket.data.utilisateur = { id: sub, email, pseudo, role };
        next();
      } catch {
        next(new Error(REALTIME_UNAUTHORIZED));
      }
    });
  }

  /** Room personnelle : seul le serveur y place un client, elle ne se demande pas. */
  async handleConnection(socket: RealtimeSocket): Promise<void> {
    const { utilisateur } = socket.data;
    if (utilisateur) await socket.join(`user:${utilisateur.id}`);
  }

  @SubscribeMessage(REALTIME_COMMANDS.SUBSCRIBE)
  async subscribe(
    @ConnectedSocket() socket: RealtimeSocket,
    @MessageBody() data: unknown,
  ): Promise<SubscriptionAck> {
    const topic = RealtimeTopicSchema.safeParse(data);
    if (!topic.success) return { ok: false, error: "INVALID_TOPIC" };

    try {
      if (!(await this.estVisible(topic.data, socket.data.utilisateur))) {
        return { ok: false, error: "NOT_FOUND" };
      }
      await socket.join(roomOf(topic.data));
      return { ok: true };
    } catch (error) {
      this.logger.error(
        `Abonnement à ${roomOf(topic.data)} : ${error instanceof Error ? error.message : String(error)}`,
      );
      return { ok: false, error: "INTERNAL_ERROR" };
    }
  }

  @SubscribeMessage(REALTIME_COMMANDS.UNSUBSCRIBE)
  async unsubscribe(
    @ConnectedSocket() socket: RealtimeSocket,
    @MessageBody() data: unknown,
  ): Promise<SubscriptionAck> {
    const topic = RealtimeTopicSchema.safeParse(data);
    if (!topic.success) return { ok: false, error: "INVALID_TOPIC" };
    await socket.leave(roomOf(topic.data));
    return { ok: true };
  }

  @OnEvent(DOMAIN_EVENTS.MATCH_RESULT_RECORDED)
  diffuserResultat(event: MatchResultRecorded): void {
    // Champ par champ : un champ ajouté à l'événement interne n'est pas diffusé par accident.
    const message: MatchResultRecordedMessage = {
      type: REALTIME_EVENTS.MATCH_RESULT_RECORDED,
      eventId: event.eventId,
      tournoiId: event.tournamentId,
      matchId: event.matchId,
      correction: event.isCorrection,
      date: event.timestamp.toISOString(),
    };
    try {
      // Les deux rooms en un seul envoi : un client présent dans les deux ne le reçoit qu'une fois.
      this.server
        .to([
          roomOf({ type: "tournoi", id: message.tournoiId }),
          roomOf({ type: "match", id: message.matchId }),
        ])
        .emit(message.type, message);
    } catch (error) {
      // ADR-004 : un abonné gère ses erreurs, la saisie du résultat n'en dépend pas.
      this.logger.error(
        { eventId: event.eventId, matchId: event.matchId, error },
        "Résultat enregistré, mais pas diffusé",
      );
    }
  }

  /** Les mêmes droits que l'API : un tournoi sur invitation n'existe pas pour un non-admin. */
  private async estVisible(topic: RealtimeTopic, utilisateur?: AuthUser): Promise<boolean> {
    let tournoiId = topic.id;
    if (topic.type === "match") {
      const match = await this.prisma.match.findUnique({
        where: { id: topic.id },
        select: { etape: { select: { tournoiId: true } } },
      });
      if (!match) return false;
      tournoiId = match.etape.tournoiId;
    }
    return (await this.tournoiService.getTournoiById(tournoiId, utilisateur)) !== null;
  }
}
