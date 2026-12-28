/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unused-vars */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { RealtimeClient } from "../realtime.client.js";
import { io, Socket } from "socket.io-client";

vi.mock("socket.io-client");

describe("RealtimeClient", () => {
  let client: RealtimeClient;
  let mockSocket: any;

  beforeEach(() => {
    mockSocket = {
      connected: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      emit: vi.fn(),
      on: vi.fn((event: string, callback: any) => {
        mockSocket[`_callback_${event}`] = callback;
      }),
      off: vi.fn(),
      once: vi.fn(),
    };

    (io as any).mockReturnValue(mockSocket);

    client = new RealtimeClient({
      url: "http://localhost:3000",
      token: "test-token",
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("connect", () => {
    it("should connect successfully", async () => {
      const connectedSocket = {
        ...mockSocket,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
      };
      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
        token: "test-token",
      });

      await client.connect();
      expect(io).toHaveBeenCalledWith(
        "http://localhost:3000",
        expect.objectContaining({
          auth: { token: "test-token" },
          reconnection: true,
        }),
      );
    });

    it("should reject on connection error", async () => {
      const errorSocket = {
        ...mockSocket,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect_error") {
            setTimeout(() => callback(new Error("Connection failed")), 0);
          }
        }),
      };
      (io as any).mockReturnValue(errorSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await expect(client.connect()).rejects.toThrow("Connection failed");
    });

    it("should use default reconnection options", async () => {
      const connectedSocket = {
        ...mockSocket,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
      };
      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      expect(io).toHaveBeenCalledWith(
        "http://localhost:3000",
        expect.objectContaining({
          reconnection: true,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 5000,
          reconnectionAttempts: 5,
        }),
      );
    });
  });

  describe("disconnect", () => {
    it("should disconnect socket", async () => {
      const connectedSocket = {
        ...mockSocket,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
        disconnect: vi.fn(),
      };
      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();
      client.disconnect();

      expect(connectedSocket.disconnect).toHaveBeenCalled();
    });
  });

  describe("isConnected", () => {
    it("should return connection status", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();
      expect(client.isConnected()).toBe(true);
    });

    it("should return false when not connected", () => {
      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      expect(client.isConnected()).toBe(false);
    });
  });

  describe("Room subscriptions - Tournoi", () => {
    it("should subscribe to tournoi room", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
          mockSocket[`_callback_${event}`] = callback;
        }),
        emit: vi.fn(),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      const callback = vi.fn();
      client.subscribeTournoi("tournoi-123", callback);

      expect(connectedSocket.emit).toHaveBeenCalledWith("subscribe:tournoi", {
        tournoiId: "tournoi-123",
      });
    });

    it("should unsubscribe from tournoi room", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
        emit: vi.fn(),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      client.unsubscribeTournoi("tournoi-123");

      expect(connectedSocket.emit).toHaveBeenCalledWith("unsubscribe:tournoi", {
        tournoiId: "tournoi-123",
      });
    });
  });

  describe("Room subscriptions - Match", () => {
    it("should subscribe to match room", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
        emit: vi.fn(),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      const callback = vi.fn();
      client.subscribeMatch("match-123", callback);

      expect(connectedSocket.emit).toHaveBeenCalledWith("subscribe:match", {
        matchId: "match-123",
      });
    });

    it("should unsubscribe from match room", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
        emit: vi.fn(),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      client.unsubscribeMatch("match-123");

      expect(connectedSocket.emit).toHaveBeenCalledWith("unsubscribe:match", {
        matchId: "match-123",
      });
    });
  });

  describe("Room subscriptions - Groupe", () => {
    it("should subscribe to groupe room", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
        emit: vi.fn(),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      const callback = vi.fn();
      client.subscribeGroupe("groupe-123", callback);

      expect(connectedSocket.emit).toHaveBeenCalledWith("subscribe:groupe", {
        groupeId: "groupe-123",
      });
    });

    it("should unsubscribe from groupe room", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
        emit: vi.fn(),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      client.unsubscribeGroupe("groupe-123");

      expect(connectedSocket.emit).toHaveBeenCalledWith("unsubscribe:groupe", {
        groupeId: "groupe-123",
      });
    });
  });

  describe("Event listeners", () => {
    it("should listen to tournoi:created events", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
          mockSocket[`_callback_${event}`] = callback;
        }),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      const callback = vi.fn();
      client.onTournoiCreated(callback);

      expect(connectedSocket.on).toHaveBeenCalledWith("tournoi:created", expect.any(Function));
    });

    it("should listen to match:started events", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
          mockSocket[`_callback_${event}`] = callback;
        }),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      const callback = vi.fn();
      client.onMatchStarted(callback);

      expect(connectedSocket.on).toHaveBeenCalledWith("match:started", expect.any(Function));
    });

    it("should listen to pronostic:scored events", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
          mockSocket[`_callback_${event}`] = callback;
        }),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      const callback = vi.fn();
      client.onPronosticScored(callback);

      expect(connectedSocket.on).toHaveBeenCalledWith("pronostic:scored", expect.any(Function));
    });
  });

  describe("Edge cases", () => {
    it("should throw error when emitting without connection", () => {
      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      expect(() => client.emit("test", {})).toThrow("Socket not connected");
    });

    it("should throw error when subscribing without connection", () => {
      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      expect(() => client.subscribeTournoi("tournoi-123", vi.fn())).toThrow("Socket not connected");
    });

    it("should handle multiple subscriptions to same room", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
        emit: vi.fn(),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      const callback1 = vi.fn();
      const callback2 = vi.fn();

      client.subscribeTournoi("tournoi-123", callback1);
      client.subscribeTournoi("tournoi-123", callback2);

      expect(connectedSocket.emit).toHaveBeenCalledTimes(2);
      expect(connectedSocket.emit).toHaveBeenNthCalledWith(1, "subscribe:tournoi", {
        tournoiId: "tournoi-123",
      });
      expect(connectedSocket.emit).toHaveBeenNthCalledWith(2, "subscribe:tournoi", {
        tournoiId: "tournoi-123",
      });
    });
  });

  describe("Regression tests", () => {
    it("should not throw on disconnect if not connected", () => {
      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      expect(() => client.disconnect()).not.toThrow();
    });

    it("should properly return unsubscribe function from subscribeTournoi", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
          mockSocket[`_callback_${event}`] = callback;
        }),
        off: vi.fn(),
        emit: vi.fn(),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      const callback = vi.fn();
      const unsubscribe = client.subscribeTournoi("tournoi-123", callback);

      expect(typeof unsubscribe).toBe("function");
    });

    it("should maintain separate subscriptions for different room types", async () => {
      const connectedSocket = {
        ...mockSocket,
        connected: true,
        on: vi.fn((event: string, callback: any) => {
          if (event === "connect") {
            setTimeout(() => callback(), 0);
          }
        }),
        emit: vi.fn(),
      };

      (io as any).mockReturnValue(connectedSocket);

      client = new RealtimeClient({
        url: "http://localhost:3000",
      });

      await client.connect();

      client.subscribeTournoi("tournoi-123", vi.fn());
      client.subscribeMatch("match-123", vi.fn());
      client.subscribeGroupe("groupe-123", vi.fn());

      expect(connectedSocket.emit).toHaveBeenCalledWith("subscribe:tournoi", {
        tournoiId: "tournoi-123",
      });
      expect(connectedSocket.emit).toHaveBeenCalledWith("subscribe:match", {
        matchId: "match-123",
      });
      expect(connectedSocket.emit).toHaveBeenCalledWith("subscribe:groupe", {
        groupeId: "groupe-123",
      });
    });
  });
});
