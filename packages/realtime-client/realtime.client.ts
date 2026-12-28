import { io, Socket } from "socket.io-client";

export interface RealtimeClientConfig {
  url: string;
  token?: string;
  reconnection?: boolean;
  reconnectionDelay?: number;
  reconnectionDelayMax?: number;
  reconnectionAttempts?: number;
}

interface DomainEventCallback {
  (data: Record<string, unknown>): void;
}

export class RealtimeClient {
  private socket: Socket | null = null;
  private config: RealtimeClientConfig;
  private subscriptions: Map<string, Set<DomainEventCallback>> = new Map();
  private reconnectAttempts = 0;

  constructor(config: RealtimeClientConfig) {
    this.config = {
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: 5,
      ...config,
    };
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const auth = this.config.token ? { token: this.config.token } : {};

      this.socket = io(this.config.url, {
        auth,
        reconnection: this.config.reconnection,
        reconnectionDelay: this.config.reconnectionDelay,
        reconnectionDelayMax: this.config.reconnectionDelayMax,
        reconnectionAttempts: this.config.reconnectionAttempts,
        transports: ["websocket", "polling"],
      });

      this.socket.on("connect", () => {
        this.reconnectAttempts = 0;
        resolve();
      });

      this.socket.on("connect_error", (error: Error) => {
        reject(error);
      });

      this.socket.on("disconnect", () => {
        this.handleDisconnect();
      });
    });
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  isConnected(): boolean {
    return this.socket?.connected ?? false;
  }

  subscribeTournoi(tournoiId: string, callback: DomainEventCallback): () => void {
    this.emit("subscribe:tournoi", { tournoiId });
    return this.on(`tournoi:${tournoiId}`, callback);
  }

  unsubscribeTournoi(tournoiId: string): void {
    this.emit("unsubscribe:tournoi", { tournoiId });
  }

  subscribeMatch(matchId: string, callback: DomainEventCallback): () => void {
    this.emit("subscribe:match", { matchId });
    return this.on(`match:${matchId}`, callback);
  }

  unsubscribeMatch(matchId: string): void {
    this.emit("unsubscribe:match", { matchId });
  }

  subscribeGroupe(groupeId: string, callback: DomainEventCallback): () => void {
    this.emit("subscribe:groupe", { groupeId });
    return this.on(`groupe:${groupeId}`, callback);
  }

  unsubscribeGroupe(groupeId: string): void {
    this.emit("unsubscribe:groupe", { groupeId });
  }

  on(event: string, callback: DomainEventCallback): () => void {
    if (!this.socket) {
      throw new Error("Socket not connected");
    }

    if (!this.subscriptions.has(event)) {
      this.subscriptions.set(event, new Set());
    }

    this.subscriptions.get(event)!.add(callback);

    this.socket.on(event, callback);

    // Return unsubscribe function
    return () => {
      this.subscriptions.get(event)?.delete(callback);
      if (this.socket && this.subscriptions.get(event)?.size === 0) {
        this.socket.off(event);
      }
    };
  }

  once(event: string, callback: DomainEventCallback): void {
    if (!this.socket) {
      throw new Error("Socket not connected");
    }

    this.socket.once(event, callback);
  }

  emit(event: string, data?: Record<string, unknown>): void {
    if (!this.socket) {
      throw new Error("Socket not connected");
    }

    this.socket.emit(event, data);
  }

  private handleDisconnect(): void {
    this.reconnectAttempts++;
    if (this.reconnectAttempts > (this.config.reconnectionAttempts || 5)) {
      console.error("Failed to reconnect after maximum attempts");
      this.subscriptions.clear();
    }
  }

  // Listening to domain events
  onTournoiCreated(callback: DomainEventCallback): () => void {
    return this.on("tournoi:created", callback);
  }

  onTournoiStarted(callback: DomainEventCallback): () => void {
    return this.on("tournoi:started", callback);
  }

  onTournoiCompleted(callback: DomainEventCallback): () => void {
    return this.on("tournoi:completed", callback);
  }

  onMatchStarted(callback: DomainEventCallback): () => void {
    return this.on("match:started", callback);
  }

  onMatchCompleted(callback: DomainEventCallback): () => void {
    return this.on("match:completed", callback);
  }

  onMatchResultRecorded(callback: DomainEventCallback): () => void {
    return this.on("match:result_recorded", callback);
  }

  onPronosticCreated(callback: DomainEventCallback): () => void {
    return this.on("pronostic:created", callback);
  }

  onPronosticLocked(callback: DomainEventCallback): () => void {
    return this.on("pronostic:locked", callback);
  }

  onPronosticScored(callback: DomainEventCallback): () => void {
    return this.on("pronostic:scored", callback);
  }
}

export default RealtimeClient;
