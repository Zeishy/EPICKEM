import { Test } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { REALTIME_COMMANDS, type RealtimeMessage, type SubscriptionAck } from "@epickem/shared";
import { RealtimeClient } from "@epickem/realtime-client";
import { io, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DomainEventBusService } from "../../common/events/index.js";
import { PrismaService } from "../../common/prisma/index.js";
import { RealtimeGateway } from "../realtime.gateway.js";
import { RealtimeIoAdapter } from "../realtime.adapter.js";

/**
 * L'application entière (`AppModule`), servie sur un vrai port, avec le client partagé et de vrais
 * sockets. Seule la base est remplacée : c'est le vrai bus d'événements qui émet.
 */
const PUBLIC = "ctournoi0000000000public";
const PRIVE = "ctournoi00000000000prive";
const MATCH_PUBLIC = "cmatch000000000000public";
const MATCH_PRIVE = "cmatch0000000000000prive";
const SECRET = "secret-de-test-secret-de-test";

const tournois = [
  { id: PUBLIC, visibilite: "PUBLIQUE" },
  { id: PRIVE, visibilite: "INVITATION" },
];
const matchs = [
  { id: MATCH_PUBLIC, etape: { tournoiId: PUBLIC } },
  { id: MATCH_PRIVE, etape: { tournoiId: PRIVE } },
];
const chercher =
  <T extends { id: string }>(lignes: T[]) =>
  ({ where }: { where: { id: string } }) =>
    Promise.resolve(lignes.find((ligne) => ligne.id === where.id) ?? null);

describe("temps réel, de l'événement de domaine au client", () => {
  let app: INestApplication;
  let url: string;
  let jwt: JwtService;
  let bus: DomainEventBusService;
  const clients: RealtimeClient[] = [];
  const sockets: Socket[] = [];

  beforeAll(async () => {
    vi.stubEnv("JWT_SECRET", SECRET);
    vi.stubEnv("NODE_ENV", "production");
    // Importé ici : `AppModule` lit l'environnement au chargement.
    const { AppModule } = await import("../../app.module.js");
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({
        tournoi: { findUnique: chercher(tournois) },
        match: { findUnique: chercher(matchs) },
      })
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.useWebSocketAdapter(new RealtimeIoAdapter(app, { origins: ["http://web.test"] }));
    await app.listen(0, "127.0.0.1");
    url = await app.getUrl();
    jwt = moduleRef.get(JwtService, { strict: false });
    bus = moduleRef.get(DomainEventBusService);
  });

  afterEach(() => {
    for (const client of clients.splice(0)) client.disconnect();
    for (const socket of sockets.splice(0)) socket.disconnect();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  const signer = (role: "ADMIN" | "UTILISATEUR", options = {}) =>
    jwt.sign({ sub: role, email: `${role}@epickem.test`, pseudo: role, role }, options);

  const connecter = async (token?: string) => {
    const client = new RealtimeClient({ url, token });
    clients.push(client);
    await client.connect();
    return client;
  };

  const rooms = () => app.get(RealtimeGateway)["server"].adapter.rooms;

  const emettre = (tournamentId: string, matchId: string) =>
    bus.emitMatchResultRecorded({
      matchId,
      tournamentId,
      authorUserId: "admin-secret",
      isCorrection: true,
      correctionReason: "litige-secret",
      source: "manual",
    });

  it("diffuse un résultat au tournoi et au match suivis, une fois chacun, sans donnée interne", async () => {
    const client = await connecter();
    const tournoi = vi.fn<(message: RealtimeMessage) => void>();
    const match = vi.fn<(message: RealtimeMessage) => void>();
    client.subscribeTournoi(PUBLIC, tournoi);
    client.subscribeMatch(MATCH_PUBLIC, match);
    await vi.waitFor(() => {
      expect(rooms().has(`tournoi:${PUBLIC}`)).toBe(true);
      expect(rooms().has(`match:${MATCH_PUBLIC}`)).toBe(true);
    });

    const eventId = emettre(PUBLIC, MATCH_PUBLIC);

    await vi.waitFor(() => expect(match).toHaveBeenCalled());
    const message = {
      type: "match:result_recorded",
      eventId,
      tournoiId: PUBLIC,
      matchId: MATCH_PUBLIC,
      correction: true,
      date: expect.any(String) as string,
    };
    expect(match.mock.calls).toStrictEqual([[message]]);
    expect(tournoi.mock.calls).toStrictEqual([[message]]);
  });

  it.each([
    ["un tournoi", "subscribeTournoi", PRIVE],
    ["un match", "subscribeMatch", MATCH_PRIVE],
  ] as const)("cache %s sur invitation à un non-admin", async (_cas, methode, id) => {
    for (const token of [undefined, signer("UTILISATEUR")]) {
      const refus = vi.fn();
      (await connecter(token))[methode](id, vi.fn(), refus);
      await vi.waitFor(() => expect(refus).toHaveBeenCalledWith("NOT_FOUND"));
    }
    expect([...rooms().keys()].some((room) => room.endsWith(`:${id}`))).toBe(false);

    const recu = vi.fn();
    (await connecter(signer("ADMIN")))[methode](id, recu);
    await vi.waitFor(() =>
      expect([...rooms().keys()].some((room) => room.endsWith(`:${id}`))).toBe(true),
    );
    emettre(PRIVE, MATCH_PRIVE);
    await vi.waitFor(() => expect(recu).toHaveBeenCalledTimes(1));
  });

  it("refuse un sujet inconnu", async () => {
    const refus = vi.fn();
    (await connecter()).subscribeTournoi("cinconnu0000000000000000", vi.fn(), refus);
    await vi.waitFor(() => expect(refus).toHaveBeenCalledWith("NOT_FOUND"));
  });

  it("place un utilisateur authentifié dans sa room, et refuse un jeton invalide ou expiré", async () => {
    await connecter(signer("UTILISATEUR"));
    await vi.waitFor(() => expect(rooms().has("user:UTILISATEUR")).toBe(true));

    const autreSecret = new JwtService({ secret: "un-autre-secret" }).sign({ sub: "ADMIN" });
    for (const token of ["nimporte", autreSecret, signer("ADMIN", { expiresIn: -1 })]) {
      await expect(connecter(token)).rejects.toThrow("UNAUTHORIZED");
    }
    expect(rooms().has("user:ADMIN")).toBe(false);
  });

  /** Des messages que le client partagé n'envoie jamais, mais qu'un attaquant peut forger. */
  describe("client hostile", () => {
    const ouvrir = async (auth: Record<string, unknown>) => {
      const socket = io(`${url}/realtime`, { auth, forceNew: true, transports: ["websocket"] });
      sockets.push(socket);
      await new Promise<void>((resolve) => socket.on("connect", resolve));
      return socket;
    };

    it("ne croit pas une identité fournie hors du jeton", async () => {
      const socket = await ouvrir({ user: { sub: "victime", role: "ADMIN" } });
      const ack = (await socket.emitWithAck(REALTIME_COMMANDS.SUBSCRIBE, {
        type: "tournoi",
        id: PRIVE,
      })) as SubscriptionAck;

      expect(ack).toStrictEqual({ ok: false, error: "NOT_FOUND" });
      expect(rooms().has("user:victime")).toBe(false);
    });

    it.each([
      ["une room personnelle", { type: "user", id: PUBLIC }],
      ["un identifiant mal formé", { type: "tournoi", id: "../x" }],
      ["un objet à la place de l'identifiant", { type: "tournoi", id: { not: "" } }],
      ["rien", null],
    ])("refuse %s", async (_cas, sujet) => {
      const socket = await ouvrir({});
      expect(await socket.emitWithAck(REALTIME_COMMANDS.SUBSCRIBE, sujet)).toStrictEqual({
        ok: false,
        error: "INVALID_TOPIC",
      });
    });
  });

  it("n'autorise en CORS que les origines configurées", async () => {
    const reponse = await fetch(`${url}/socket.io/?EIO=4&transport=polling`, {
      headers: { origin: "http://ailleurs.test" },
    });
    expect(reponse.headers.get("access-control-allow-origin")).toBeNull();

    const autorisee = await fetch(`${url}/socket.io/?EIO=4&transport=polling`, {
      headers: { origin: "http://web.test" },
    });
    expect(autorisee.headers.get("access-control-allow-origin")).toBe("http://web.test");
  });
});
