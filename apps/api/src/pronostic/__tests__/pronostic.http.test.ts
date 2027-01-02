import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_GUARD } from "@nestjs/core";
import type { INestApplication } from "@nestjs/common";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { PronosticController } from "../pronostic.controller.js";
import { PronosticService } from "../pronostic.service.js";
import { JwtAuthGuard, RolesGuard } from "../../auth/guards/index.js";
import { JwtStrategy } from "../../auth/strategies/index.js";
import { AllExceptionsFilter } from "../../common/filters/all-exceptions.filter.js";

/**
 * Les routes de pronostics servies en HTTP, avec les vrais guards globaux, le vrai filtre
 * d'exceptions et les vrais pipes. Seul le service est bouchonné : on vérifie qui a le droit
 * d'appeler quoi, et que l'auteur vient du jeton.
 */
describe("API des pronostics (HTTP)", () => {
  let app: INestApplication;
  let base: string;
  let tokenAdmin: string;
  let tokenJoueur: string;

  const matchId = "cmatch000000000000000001";
  const a = "cpart0000000000000000001";
  const b = "cpart0000000000000000002";

  const service = {
    createPronostic: vi.fn(),
    updatePronostic: vi.fn(),
    getPronostic: vi.fn(),
    listPronostics: vi.fn(),
    listPronosticsForMatch: vi.fn(),
    listPronosticsForUtilisateur: vi.fn(),
    lockPronostic: vi.fn(),
    cancelPronostic: vi.fn(),
    deletePronostic: vi.fn(),
  };

  beforeAll(async () => {
    const secret = "secret-de-test-secret-de-test";
    vi.stubEnv("JWT_SECRET", secret);

    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret })],
      controllers: [PronosticController],
      providers: [
        JwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: PronosticService, useValue: service },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0, "127.0.0.1");
    base = await app.getUrl();

    const jwt = moduleRef.get(JwtService);
    const signer = (role: "ADMIN" | "UTILISATEUR") =>
      jwt.sign({ sub: `${role}-1`, email: `${role}@epickem.test`, pseudo: role, role });
    tokenAdmin = signer("ADMIN");
    tokenJoueur = signer("UTILISATEUR");
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    for (const mock of Object.values(service)) mock.mockReset();
  });

  const appeler = (
    methode: string,
    chemin: string,
    { token, corps }: { token?: string; corps?: unknown } = {},
  ) =>
    fetch(`${base}${chemin}`, {
      method: methode,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(corps !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: corps !== undefined ? JSON.stringify(corps) : undefined,
    });

  const reserveesAdmin: [string, string, keyof typeof service, number][] = [
    ["POST", "/pronostics/p1/lock", "lockPronostic", 200],
    ["POST", "/pronostics/p1/cancel", "cancelPronostic", 200],
    ["DELETE", "/pronostics/p1", "deletePronostic", 204],
  ];

  it.each(reserveesAdmin)("%s %s est réservé à l'admin", async (methode, chemin, action, ok) => {
    service[action].mockResolvedValue({ id: "p1" });

    expect((await appeler(methode, chemin)).status).toBe(401);
    expect((await appeler(methode, chemin, { token: tokenJoueur })).status).toBe(403);
    expect(service[action]).not.toHaveBeenCalled();
    expect((await appeler(methode, chemin, { token: tokenAdmin })).status).toBe(ok);
  });

  it("crée au nom de l'utilisateur du jeton", async () => {
    service.createPronostic.mockResolvedValue({ id: "p1" });
    const corps = { matchId, gagnantPredictionId: a, score: { [a]: 2, [b]: 1 } };

    expect((await appeler("POST", "/pronostics", { corps })).status).toBe(401);
    const reponse = await appeler("POST", "/pronostics", { token: tokenJoueur, corps });

    expect(reponse.status).toBe(201);
    expect(service.createPronostic).toHaveBeenCalledWith(
      corps,
      expect.objectContaining({ id: "UTILISATEUR-1" }),
    );
  });

  it.each([
    ["un utilisateurId", { matchId, gagnantPredictionId: a, utilisateurId: a }],
    ["l'absence de vainqueur", { matchId }],
    ["un score pour un seul participant", { matchId, gagnantPredictionId: a, score: { [a]: 2 } }],
    ["un score négatif", { matchId, gagnantPredictionId: a, score: { [a]: 2, [b]: -1 } }],
  ])("refuse en 400 %s à la création", async (_cas, corps) => {
    expect((await appeler("POST", "/pronostics", { token: tokenJoueur, corps })).status).toBe(400);
    expect(service.createPronostic).not.toHaveBeenCalled();
  });

  it("transmet l'appelant à la modification, et refuse un corps vide", async () => {
    service.updatePronostic.mockResolvedValue({ id: "p1" });
    const modifier = (corps: unknown) =>
      appeler("PATCH", "/pronostics/p1", { token: tokenJoueur, corps });

    expect((await modifier({})).status).toBe(400);
    expect((await modifier({ score: null })).status).toBe(200);
    expect(service.updatePronostic).toHaveBeenCalledWith(
      "p1",
      { score: null },
      expect.objectContaining({ id: "UTILISATEUR-1" }),
    );
  });

  it("sert les lectures sans jeton, en transmettant l'appelant s'il y en a un", async () => {
    service.listPronosticsForMatch.mockResolvedValue([]);
    const page = { skip: 0, take: 20 };

    expect((await appeler("GET", "/pronostics/match/m1")).status).toBe(200);
    expect(service.listPronosticsForMatch).toHaveBeenLastCalledWith("m1", page, undefined);

    await appeler("GET", "/pronostics/match/m1", { token: tokenJoueur });
    expect(service.listPronosticsForMatch).toHaveBeenLastCalledWith(
      "m1",
      page,
      expect.objectContaining({ id: "UTILISATEUR-1" }),
    );
  });

  it("répond 404 pour un pronostic absent ou pas encore visible", async () => {
    service.getPronostic.mockResolvedValue(null);
    expect((await appeler("GET", "/pronostics/p1", { token: tokenJoueur })).status).toBe(404);
  });
});
