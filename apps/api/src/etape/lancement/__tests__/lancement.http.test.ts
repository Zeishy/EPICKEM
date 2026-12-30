import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_GUARD } from "@nestjs/core";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { EtapeController } from "../../etape.controller.js";
import { EtapeService } from "../../etape.service.js";
import { LancementController } from "../lancement.controller.js";
import { LancementService } from "../lancement.service.js";
import { JwtAuthGuard, RolesGuard } from "../../../auth/guards/index.js";
import { JwtStrategy } from "../../../auth/strategies/index.js";
import { AllExceptionsFilter } from "../../../common/filters/all-exceptions.filter.js";

/**
 * La route de lancement servie en HTTP, avec les vrais guards globaux, le vrai filtre
 * d'exceptions et les vrais pipes. Le contrôleur des étapes est monté avec : on vérifie que
 * `POST …/:id/lancer` n'est pas capté par la création d'une étape, qui partage le même préfixe.
 */
describe("Lancement d'une étape (HTTP)", () => {
  let app: INestApplication;
  let base: string;
  let tokenAdmin: string;
  let tokenJoueur: string;

  const lancement = { lancer: vi.fn() };
  const etapes = {
    listEtapes: vi.fn(),
    createEtape: vi.fn(),
    updateEtape: vi.fn(),
    reorderEtapes: vi.fn(),
    deleteEtape: vi.fn(),
    verifier: vi.fn(),
  };

  beforeAll(async () => {
    vi.stubEnv("JWT_SECRET", "secret-de-test-secret-de-test");

    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: "secret-de-test-secret-de-test" })],
      controllers: [EtapeController, LancementController],
      providers: [
        JwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: EtapeService, useValue: etapes },
        { provide: LancementService, useValue: lancement },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0, "127.0.0.1");
    base = (await app.getUrl()).replace("[::1]", "127.0.0.1");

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
    lancement.lancer.mockReset();
    for (const mock of Object.values(etapes)) mock.mockReset();
  });

  const lancer = (
    token: string | undefined,
    corps?: unknown,
    chemin = "/tournois/t1/etapes/e1/lancer",
  ) =>
    fetch(`${base}${chemin}`, {
      method: "POST",
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(corps !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: corps !== undefined ? JSON.stringify(corps) : undefined,
    });

  it("répond 401 sans jeton", async () => {
    expect((await lancer(undefined)).status).toBe(401);
  });

  it("répond 403 à un joueur, sans rien lancer", async () => {
    expect((await lancer(tokenJoueur)).status).toBe(403);
    expect(lancement.lancer).not.toHaveBeenCalled();
  });

  it("lance avec un corps vide, qui est le cas du seeding aléatoire : 200", async () => {
    lancement.lancer.mockResolvedValue({ etape: { id: "e1" }, participants: 8, matchs: 7 });

    const reponse = await lancer(tokenAdmin);

    expect(reponse.status).toBe(200);
    expect(await reponse.json()).toStrictEqual({
      etape: { id: "e1" },
      participants: 8,
      matchs: 7,
    });
    expect(lancement.lancer).toHaveBeenCalledWith("t1", "e1", {});
  });

  it("transmet l'ordre d'un seeding manuel et les valeurs d'un seeding par classement", async () => {
    lancement.lancer.mockResolvedValue({});

    await lancer(tokenAdmin, { ordre: ["i2", "i1"] });
    await lancer(tokenAdmin, { valeurs: { i1: 1700, i2: 1500 } });

    expect(lancement.lancer).toHaveBeenNthCalledWith(1, "t1", "e1", { ordre: ["i2", "i1"] });
    expect(lancement.lancer).toHaveBeenNthCalledWith(2, "t1", "e1", {
      valeurs: { i1: 1700, i2: 1500 },
    });
  });

  it("n'est pas capté par la création d'une étape, qui partage le préfixe", async () => {
    lancement.lancer.mockResolvedValue({});

    await lancer(tokenAdmin);

    expect(lancement.lancer).toHaveBeenCalledOnce();
    expect(etapes.createEtape).not.toHaveBeenCalled();
  });

  it.each([
    ["un réglage inconnu", { ordre: ["i1", "i2"], graine: "x" }],
    ["un ordre d'un seul participant", { ordre: ["i1"] }],
    ["un ordre avec un doublon", { ordre: ["i1", "i1"] }],
    ["une valeur qui n'est pas un nombre", { valeurs: { i1: "premier" } }],
  ])("refuse %s avec une 400", async (_cas, corps) => {
    const reponse = await lancer(tokenAdmin, corps);

    expect(reponse.status).toBe(400);
    expect(lancement.lancer).not.toHaveBeenCalled();
  });

  it("traduit un refus de lancement en 409", async () => {
    lancement.lancer.mockRejectedValue(new ConflictException("déjà lancée"));

    expect((await lancer(tokenAdmin)).status).toBe(409);
  });

  it("traduit une étape inconnue en 404", async () => {
    lancement.lancer.mockRejectedValue(new NotFoundException("absente"));

    expect((await lancer(tokenAdmin)).status).toBe(404);
  });
});
