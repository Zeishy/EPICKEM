import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { REALTIME_EVENTS, type RealtimeMessage, type SubscriptionAck } from "@epickem/shared";
import { Server } from "socket.io";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RealtimeClient } from "./realtime-client.ts";

/** Le client face à un vrai serveur Socket.IO, réduit au protocole : rien n'est bouchonné. */
interface Recu {
  commande: string;
  id: string;
}

let port = 0;
let io: Server;
let recus: Recu[];
let jetons: unknown[];
const clients: RealtimeClient[] = [];

async function demarrer(): Promise<void> {
  const http = createServer();
  io = new Server(http);
  io.of("/realtime")
    .use((socket, next) => {
      jetons.push(socket.handshake.auth.token);
      next(socket.handshake.auth.token === "invalide" ? new Error("UNAUTHORIZED") : undefined);
    })
    .on("connection", (socket) => {
      socket.on("subscribe", (sujet: { id: string }, ack: (reponse: SubscriptionAck) => void) => {
        recus.push({ commande: "subscribe", id: sujet.id });
        ack(sujet.id === "prive" ? { ok: false, error: "NOT_FOUND" } : { ok: true });
      });
      socket.on("unsubscribe", (sujet: { id: string }) => {
        recus.push({ commande: "unsubscribe", id: sujet.id });
      });
    });
  await new Promise<void>((resolve) => http.listen(port, "127.0.0.1", resolve));
  port = (http.address() as AddressInfo).port;
}

const creer = (token?: string | (() => string | undefined)) => {
  const client = new RealtimeClient({
    url: `http://127.0.0.1:${port}`,
    token,
    reconnectionDelay: 20,
  });
  clients.push(client);
  return client;
};

const resultat = (tournoiId: string, matchId: string): RealtimeMessage => ({
  type: REALTIME_EVENTS.MATCH_RESULT_RECORDED,
  eventId: "e1",
  tournoiId,
  matchId,
  correction: false,
  date: "2026-12-30T12:00:00.000Z",
});

const diffuser = (message: RealtimeMessage) => io.of("/realtime").emit(message.type, message);
const abonnements = () => recus.filter((r) => r.commande === "subscribe").map((r) => r.id);

beforeEach(async () => {
  port = 0;
  recus = [];
  jetons = [];
  await demarrer();
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect();
  await io.close();
});

describe("RealtimeClient", () => {
  it("remet un message à ceux qui suivent son tournoi ou son match, et à eux seuls", async () => {
    const client = creer();
    const tournoi = vi.fn();
    const match = vi.fn();
    const autre = vi.fn();
    await client.connect();
    client.subscribeTournoi("t1", tournoi);
    client.subscribeMatch("m1", match);
    client.subscribeMatch("m2", autre);
    await vi.waitFor(() => expect(abonnements()).toHaveLength(3));

    diffuser(resultat("t1", "m1"));

    await vi.waitFor(() => expect(match).toHaveBeenCalledTimes(1));
    expect(tournoi).toHaveBeenCalledExactlyOnceWith(resultat("t1", "m1"));
    expect(autre).not.toHaveBeenCalled();
  });

  it("accepte un abonnement avant la connexion", async () => {
    const client = creer();
    client.subscribeTournoi("t1", vi.fn());
    await client.connect();
    await vi.waitFor(() => expect(abonnements()).toStrictEqual(["t1"]));
  });

  it("ne se désabonne du serveur qu'au départ du dernier abonné", async () => {
    const client = creer();
    const restant = vi.fn();
    await client.connect();
    const quitter = client.subscribeMatch("m1", vi.fn());
    const quitterAussi = client.subscribeMatch("m1", restant);

    quitter();
    quitter();
    await vi.waitFor(() => expect(abonnements()).toHaveLength(2));
    diffuser(resultat("t1", "m1"));
    await vi.waitFor(() => expect(restant).toHaveBeenCalledTimes(1));
    expect(recus).not.toContainEqual({ commande: "unsubscribe", id: "m1" });

    quitterAussi();
    await vi.waitFor(() => expect(recus).toContainEqual({ commande: "unsubscribe", id: "m1" }));
  });

  it("signale un abonnement refusé", async () => {
    const client = creer();
    const refus = vi.fn();
    client.subscribeTournoi("prive", vi.fn(), refus);
    await client.connect();
    await vi.waitFor(() => expect(refus).toHaveBeenCalledWith("NOT_FOUND"));
  });

  it("reprend ses abonnements après une coupure réseau", async () => {
    const client = creer();
    const recu = vi.fn();
    const reconnecte = vi.fn();
    client.subscribeMatch("m1", recu);
    client.onReconnect(reconnecte);
    await client.connect();
    await vi.waitFor(() => expect(abonnements()).toHaveLength(1));
    expect(reconnecte).not.toHaveBeenCalled();

    for (const socket of io.of("/realtime").sockets.values()) socket.conn.close();

    await vi.waitFor(() => expect(abonnements()).toStrictEqual(["m1", "m1"]));
    expect(reconnecte).toHaveBeenCalledTimes(1);
    diffuser(resultat("t1", "m1"));
    await vi.waitFor(() => expect(recu).toHaveBeenCalledTimes(1));
  });

  it("reprend ses abonnements après un redémarrage du serveur", async () => {
    const client = creer();
    client.subscribeMatch("m1", vi.fn());
    await client.connect();
    await vi.waitFor(() => expect(abonnements()).toHaveLength(1));

    await io.close();
    await vi.waitFor(() => expect(client.isConnected()).toBe(false));
    await demarrer();

    await vi.waitFor(() => expect(abonnements()).toStrictEqual(["m1", "m1"]), { timeout: 5000 });
  });

  it("ne rejette pas connect() sur une panne passagère : il attend le serveur", async () => {
    await io.close();
    const connexion = creer().connect();
    await new Promise((resolve) => setTimeout(resolve, 60));
    await demarrer();
    await expect(connexion).resolves.toBeUndefined();
  });

  it("rejette connect() quand le serveur refuse le jeton", async () => {
    await expect(creer("invalide").connect()).rejects.toThrow("UNAUTHORIZED");
  });

  it("rejette connect() si disconnect() est appelé avant", async () => {
    const client = creer();
    const connexion = client.connect();
    client.disconnect();
    await expect(connexion).rejects.toThrow("abandonnée");
  });

  it("redemande le jeton à chaque connexion", async () => {
    let numero = 0;
    const client = creer(() => `jeton-${++numero}`);
    await client.connect();
    client.disconnect();
    await client.connect();
    expect(jetons).toStrictEqual(["jeton-1", "jeton-2"]);
  });
});
