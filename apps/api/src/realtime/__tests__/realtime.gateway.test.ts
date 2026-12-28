import { Test, TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { RealtimeGateway } from "../realtime.gateway.js";
import type { Server, Socket } from "socket.io";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { JwtPayload } from "../auth.types.js";

describe("RealtimeGateway", () => {
  let gateway: RealtimeGateway;
  let mockServer: Partial<Server>;
  let mockSocket: Partial<Socket>;

  beforeEach(async () => {
    // Create mock Socket.IO server
    mockServer = {
      emit: vi.fn(),
      to: vi.fn().mockReturnThis(),
    };

    // Create mock Socket
    mockSocket = {
      id: "socket-123",
      handshake: {
        auth: {
          user: {
            sub: "user-123",
            email: "test@example.com",
            pseudo: "test",
            role: "UTILISATEUR",
          } as JwtPayload,
        },
      } as never,
      join: vi.fn(),
      leave: vi.fn(),
    };

    // Create module
    const module: TestingModule = await Test.createTestingModule({
      providers: [RealtimeGateway, EventEmitter2],
    }).compile();

    gateway = module.get<RealtimeGateway>(RealtimeGateway);

    // Inject mock server
    gateway.server = mockServer as Server;
  });

  describe("handleConnection", () => {
    it("should join user room on connection with authenticated user", () => {
      gateway.handleConnection(mockSocket as Socket);
      expect(mockSocket.join).toHaveBeenCalledWith("user:user-123");
    });

    it("should handle connection without authentication", () => {
      const unauthSocket = {
        ...mockSocket,
        handshake: {
          auth: {},
        },
      };

      gateway.handleConnection(unauthSocket as Socket);
      expect(unauthSocket.join).not.toHaveBeenCalled();
    });
  });

  describe("handleDisconnect", () => {
    it("should handle client disconnection", () => {
      expect(() => gateway.handleDisconnect(mockSocket as Socket)).not.toThrow();
    });
  });

  describe("Room subscriptions - Tournoi", () => {
    it("should subscribe to tournoi room", () => {
      gateway.subscribeTournoi(mockSocket as Socket, { tournoiId: "tournoi-123" });
      expect(mockSocket.join).toHaveBeenCalledWith("tournoi:tournoi-123");
    });

    it("should unsubscribe from tournoi room", () => {
      gateway.unsubscribeTournoi(mockSocket as Socket, { tournoiId: "tournoi-123" });
      expect(mockSocket.leave).toHaveBeenCalledWith("tournoi:tournoi-123");
    });
  });

  describe("Room subscriptions - Match", () => {
    it("should subscribe to match room", () => {
      gateway.subscribeMatch(mockSocket as Socket, { matchId: "match-123" });
      expect(mockSocket.join).toHaveBeenCalledWith("match:match-123");
    });

    it("should unsubscribe from match room", () => {
      gateway.unsubscribeMatch(mockSocket as Socket, { matchId: "match-123" });
      expect(mockSocket.leave).toHaveBeenCalledWith("match:match-123");
    });
  });

  describe("Room subscriptions - Groupe", () => {
    it("should subscribe to groupe room", () => {
      gateway.subscribeGroupe(mockSocket as Socket, { groupeId: "groupe-123" });
      expect(mockSocket.join).toHaveBeenCalledWith("groupe:groupe-123");
    });

    it("should unsubscribe from groupe room", () => {
      gateway.unsubscribeGroupe(mockSocket as Socket, { groupeId: "groupe-123" });
      expect(mockSocket.leave).toHaveBeenCalledWith("groupe:groupe-123");
    });
  });

  describe("Domain events - Tournoi", () => {
    it("should emit tournoi:created event globally", () => {
      const data = { tournoiId: "tournoi-123", name: "Test Tournament" };
      gateway.emitTournoiCreated(data);
      expect(mockServer.emit).toHaveBeenCalledWith("tournoi:created", data);
    });

    it("should emit tournoi:started to tournoi room", () => {
      const data = { tournoiId: "tournoi-123", startedAt: new Date() };
      gateway.emitTournoiStarted(data);
      expect(mockServer.to).toHaveBeenCalledWith("tournoi:tournoi-123");
    });

    it("should emit tournoi:completed to tournoi room", () => {
      const data = { tournoiId: "tournoi-123", completedAt: new Date() };
      gateway.emitTournoiCompleted(data);
      expect(mockServer.to).toHaveBeenCalledWith("tournoi:tournoi-123");
    });
  });

  describe("Domain events - Match", () => {
    it("should emit match:started to match room", () => {
      const data = { matchId: "match-123", tournoiId: "tournoi-123", startedAt: new Date() };
      gateway.emitMatchStarted(data);
      expect(mockServer.to).toHaveBeenCalledWith("match:match-123");
    });

    it("should emit match:started to tournoi room if etapeId exists", () => {
      const data = {
        matchId: "match-123",
        tournoiId: "tournoi-123",
        etapeId: "etape-123",
        startedAt: new Date(),
      };
      gateway.emitMatchStarted(data);
      expect(mockServer.to).toHaveBeenCalledWith("match:match-123");
      expect(mockServer.to).toHaveBeenCalledWith("tournoi:tournoi-123");
    });

    it("should emit match:completed to match and tournoi rooms", () => {
      const data = { matchId: "match-123", tournoiId: "tournoi-123", completedAt: new Date() };
      gateway.emitMatchCompleted(data);
      expect(mockServer.to).toHaveBeenCalledWith("match:match-123");
      expect(mockServer.to).toHaveBeenCalledWith("tournoi:tournoi-123");
    });

    it("should emit match:result_recorded to match and tournoi rooms", () => {
      const data = {
        matchId: "match-123",
        tournoiId: "tournoi-123",
        result: "win",
        recordedAt: new Date(),
      };
      gateway.emitMatchResultRecorded(data);
      expect(mockServer.to).toHaveBeenCalledWith("match:match-123");
      expect(mockServer.to).toHaveBeenCalledWith("tournoi:tournoi-123");
    });
  });

  describe("Domain events - Pronostic", () => {
    it("should emit pronostic:created to match room", () => {
      const data = { pronosticId: "prono-123", matchId: "match-123" };
      gateway.emitPronosticCreated(data);
      expect(mockServer.to).toHaveBeenCalledWith("match:match-123");
    });

    it("should emit pronostic:locked to match room", () => {
      const data = { pronosticId: "prono-123", matchId: "match-123", lockedAt: new Date() };
      gateway.emitPronosticLocked(data);
      expect(mockServer.to).toHaveBeenCalledWith("match:match-123");
    });

    it("should emit pronostic:scored to match room", () => {
      const data = {
        pronosticId: "prono-123",
        matchId: "match-123",
        points: 10,
        scoredAt: new Date(),
      };
      gateway.emitPronosticScored(data);
      expect(mockServer.to).toHaveBeenCalledWith("match:match-123");
    });
  });

  describe("Edge cases", () => {
    it("should handle multiple room subscriptions for same client", () => {
      gateway.subscribeTournoi(mockSocket as Socket, { tournoiId: "tournoi-123" });
      gateway.subscribeMatch(mockSocket as Socket, { matchId: "match-123" });
      gateway.subscribeGroupe(mockSocket as Socket, { groupeId: "groupe-123" });

      expect(mockSocket.join).toHaveBeenCalledWith("tournoi:tournoi-123");
      expect(mockSocket.join).toHaveBeenCalledWith("match:match-123");
      expect(mockSocket.join).toHaveBeenCalledWith("groupe:groupe-123");
    });

    it("should handle subscription with special characters in IDs", () => {
      gateway.subscribeTournoi(mockSocket as Socket, { tournoiId: "tournoi-123-abc_def" });
      expect(mockSocket.join).toHaveBeenCalledWith("tournoi:tournoi-123-abc_def");
    });

    it("should handle match started event with tournoiId as fallback", () => {
      const data = {
        matchId: "match-123",
        tournoiId: "tournoi-123",
        startedAt: new Date(),
      };
      gateway.emitMatchStarted(data);
      expect(mockServer.to).toHaveBeenCalledWith("match:match-123");
    });

    it("should emit event even if matchId is missing for match events", () => {
      const data = { tournoiId: "tournoi-123" };
      expect(() => gateway.emitMatchCompleted(data)).not.toThrow();
    });
  });

  describe("Regression tests", () => {
    it("should not emit to wrong rooms on tournoi events", () => {
      const data = { tournoiId: "tournoi-123", name: "Test" };
      gateway.emitTournoiCreated(data);

      expect(mockServer.to).not.toHaveBeenCalled();
      expect(mockServer.emit).toHaveBeenCalledWith("tournoi:created", data);
    });

    it("should maintain room isolation between events", () => {
      const matchData = { matchId: "match-123", tournoiId: "tournoi-123" };
      const tournoiData = { tournoiId: "tournoi-456" };

      gateway.emitMatchCompleted(matchData);
      gateway.emitTournoiStarted(tournoiData);

      const toCalls = (mockServer.to as ReturnType<typeof vi.fn>).mock.calls;
      expect(toCalls).toContainEqual(["match:match-123"]);
      expect(toCalls).toContainEqual(["tournoi:tournoi-456"]);
    });

    it("should handle rapid subscription/unsubscription", () => {
      gateway.subscribeTournoi(mockSocket as Socket, { tournoiId: "tournoi-123" });
      gateway.unsubscribeTournoi(mockSocket as Socket, { tournoiId: "tournoi-123" });
      gateway.subscribeTournoi(mockSocket as Socket, { tournoiId: "tournoi-123" });

      const joinCalls = (mockSocket.join as ReturnType<typeof vi.fn>).mock.calls.filter(
        (call: unknown[]) => call[0] === "tournoi:tournoi-123",
      );
      const leaveCalls = (mockSocket.leave as ReturnType<typeof vi.fn>).mock.calls.filter(
        (call: unknown[]) => call[0] === "tournoi:tournoi-123",
      );

      expect(joinCalls.length).toBe(2);
      expect(leaveCalls.length).toBe(1);
    });
  });
});
