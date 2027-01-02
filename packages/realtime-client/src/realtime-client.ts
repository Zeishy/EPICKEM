import {
  REALTIME_COMMANDS,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  type RealtimeMessage,
  type RealtimeTopic,
  type SubscriptionAck,
} from "@epickem/shared";
import { io, type Socket } from "socket.io-client";

export interface RealtimeClientConfig {
  /** Adresse de l'API, sans l'espace de noms : `http://localhost:3000`. */
  url: string;
  /**
   * Jeton JWT ; sans jeton, la connexion est anonyme et ne suit que les tournois publics. Une
   * fonction est rappelée à chaque connexion : elle peut fournir un jeton renouvelé.
   */
  token?: string | (() => string | undefined);
  /** Premier délai avant une reconnexion, en ms. Il double ensuite, jusqu'à 5 s. */
  reconnectionDelay?: number;
}

export type MessageListener = (message: RealtimeMessage) => void;
export type SubscriptionError = Extract<SubscriptionAck, { ok: false }>["error"];

interface Subscription {
  topic: RealtimeTopic;
  /** Un objet par abonnement : le même callback peut s'abonner deux fois. */
  listeners: Set<{ onMessage: MessageListener; onError?: (error: SubscriptionError) => void }>;
}

const DEFAULT_RECONNECTION_DELAY = 1000;

/**
 * Client temps réel, pour le web et le mobile.
 *
 * Les abonnements appartiennent au client, pas à la connexion : on peut s'abonner avant
 * `connect()`, et ils sont rejoués à chaque reconnexion.
 */
export class RealtimeClient {
  private readonly socket: Socket;
  private readonly subscriptions = new Map<string, Subscription>();
  private readonly reconnectListeners = new Set<() => void>();
  private readonly abortConnect = new Set<() => void>();
  private readonly reconnectionDelay: number;
  private restartTimer: ReturnType<typeof setTimeout> | undefined;
  private connectedOnce = false;

  constructor({ url, token, reconnectionDelay }: RealtimeClientConfig) {
    this.reconnectionDelay = reconnectionDelay ?? DEFAULT_RECONNECTION_DELAY;
    this.socket = io(`${url.replace(/\/+$/, "")}${REALTIME_NAMESPACE}`, {
      autoConnect: false,
      // Une connexion par client : sinon deux clients de la même page partageraient la leur.
      forceNew: true,
      transports: ["websocket", "polling"],
      reconnectionDelay: this.reconnectionDelay,
      auth: (send) => {
        const value = typeof token === "function" ? token() : token;
        send(value === undefined ? {} : { token: value });
      },
    });

    this.socket.on("connect", () => this.handleConnect());
    this.socket.on("disconnect", (reason) => {
      // Socket.IO ne se reconnecte pas seul quand c'est le serveur qui ferme, par exemple au
      // redémarrage de l'API.
      if (reason === "io server disconnect") {
        this.restartTimer = setTimeout(() => this.socket.connect(), this.reconnectionDelay);
      }
    });
    for (const event of Object.values(REALTIME_EVENTS)) {
      this.socket.on(event, (message: RealtimeMessage) => this.dispatch(message));
    }
  }

  /**
   * Se connecte. Une panne réseau ne rejette pas : le client réessaie jusqu'à réussir. La promesse
   * n'est rejetée que si le serveur refuse la connexion (jeton invalide), ou si `disconnect()` est
   * appelé avant qu'elle n'aboutisse.
   */
  connect(): Promise<void> {
    if (this.socket.connected) return Promise.resolve();

    return new Promise((resolve, reject) => {
      const stop = () => {
        this.socket.off("connect", onConnect);
        this.socket.off("connect_error", onError);
        this.abortConnect.delete(onAbort);
      };
      const onConnect = () => {
        stop();
        resolve();
      };
      const onError = (error: Error) => {
        // `active` reste vrai tant que Socket.IO réessaie de lui-même.
        if (this.socket.active) return;
        stop();
        reject(error);
      };
      const onAbort = () => {
        stop();
        reject(new Error("Connexion abandonnée"));
      };
      this.socket.on("connect", onConnect);
      this.socket.on("connect_error", onError);
      this.abortConnect.add(onAbort);
      this.socket.connect();
    });
  }

  /** Ferme la connexion. Les abonnements sont gardés, et rejoués au prochain `connect()`. */
  disconnect(): void {
    clearTimeout(this.restartTimer);
    this.socket.disconnect();
    for (const abort of [...this.abortConnect]) abort();
  }

  isConnected(): boolean {
    return this.socket.connected;
  }

  /** Suit tous les matchs d'un tournoi. Renvoie la fonction qui met fin à l'abonnement. */
  subscribeTournoi(
    id: string,
    onMessage: MessageListener,
    onError?: (error: SubscriptionError) => void,
  ): () => void {
    return this.subscribe({ type: "tournoi", id }, onMessage, onError);
  }

  /** Suit un match. Renvoie la fonction qui met fin à l'abonnement. */
  subscribeMatch(
    id: string,
    onMessage: MessageListener,
    onError?: (error: SubscriptionError) => void,
  ): () => void {
    return this.subscribe({ type: "match", id }, onMessage, onError);
  }

  /**
   * Appelé après chaque reconnexion, abonnements déjà redemandés. Les messages émis pendant la
   * coupure sont perdus : c'est le moment de recharger les données affichées.
   */
  onReconnect(listener: () => void): () => void {
    this.reconnectListeners.add(listener);
    return () => {
      this.reconnectListeners.delete(listener);
    };
  }

  private subscribe(
    topic: RealtimeTopic,
    onMessage: MessageListener,
    onError?: (error: SubscriptionError) => void,
  ): () => void {
    const key = keyOf(topic);
    let subscription = this.subscriptions.get(key);
    if (!subscription) {
      subscription = { topic, listeners: new Set() };
      this.subscriptions.set(key, subscription);
    }
    const listener = { onMessage, onError };
    subscription.listeners.add(listener);
    // Redemander un sujet déjà suivi est sans effet, et donne sa réponse à ce nouvel abonné.
    if (this.socket.connected) this.request(subscription, [listener]);

    const current = subscription;
    return () => {
      if (!current.listeners.delete(listener) || current.listeners.size > 0) return;
      this.subscriptions.delete(key);
      if (this.socket.connected) this.socket.emit(REALTIME_COMMANDS.UNSUBSCRIBE, topic);
    };
  }

  private request(
    subscription: Subscription,
    listeners: Iterable<{ onError?: (error: SubscriptionError) => void }>,
  ): void {
    const concerned = [...listeners];
    this.socket.emit(REALTIME_COMMANDS.SUBSCRIBE, subscription.topic, (ack: SubscriptionAck) => {
      if (ack.ok) return;
      for (const { onError } of concerned) onError?.(ack.error);
    });
  }

  private handleConnect(): void {
    // Le serveur oublie les abonnements d'une connexion fermée.
    for (const subscription of this.subscriptions.values()) {
      this.request(subscription, subscription.listeners);
    }
    if (this.connectedOnce) {
      for (const listener of [...this.reconnectListeners]) listener();
    }
    this.connectedOnce = true;
  }

  /** Remet un message à ceux qui suivent son tournoi ou son match. */
  private dispatch(message: RealtimeMessage): void {
    const topics: RealtimeTopic[] = [
      { type: "tournoi", id: message.tournoiId },
      { type: "match", id: message.matchId },
    ];
    for (const topic of topics) {
      const listeners = this.subscriptions.get(keyOf(topic))?.listeners ?? [];
      for (const { onMessage } of [...listeners]) onMessage(message);
    }
  }
}

function keyOf({ type, id }: RealtimeTopic): string {
  return `${type}:${id}`;
}
