import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_GUARD } from "@nestjs/core";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { InscriptionController } from "../inscription.controller.js";
import { InscriptionService } from "../inscription.service.js";
import { JwtAuthGuard, RolesGuard } from "../../auth/guards/index.js";
import { JwtStrategy } from "../../auth/strategies/index.js";
import { AllExceptionsFilter } from "../../common/filters/all-exceptions.filter.js";

/**
 * Les routes d'inscription servies en HTTP, avec les vrais guards globaux (JWT puis rôle), le
 * vrai filtre d'exceptions et les vrais pipes de validation. Seul le service est bouchonné : on
 * vérifie le contrat HTTP (qui a le droit, quels statuts, quelle validation).
 */
describe("API des inscriptions (HTTP)", () => {
  let app: INestApplication;
  let base: string;
  let tokenAdmin: string;
  let tokenJoueur: string;

  const service = {
    listInscriptions: vi.fn(),
    getMonInscription: vi.fn(),
    inscrire: vi.fn(),
    seDesinscrire: vi.fn(),
    inscrireParAdmin: vi.fn(),
    decider: vi.fn(),
  };

  beforeAll(async () => {
    vi.stubEnv("JWT_SECRET", "secret-de-test-secret-de-test");

    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: "secret-de-test-secret-de-test" })],
      controllers: [InscriptionController],
      providers: [
        JwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: InscriptionService, useValue: service },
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

  describe("lecture publique des participants", () => {
    it("sert la liste sans jeton, sans utilisateur", async () => {
      service.listInscriptions.mockResolvedValue([]);

      const reponse = await appeler("GET", "/tournois/t1/inscriptions");

      expect(reponse.status).toBe(200);
      expect(service.listInscriptions).toHaveBeenCalledWith("t1", { take: 50 }, undefined);
    });

    it("transmet l'utilisateur connecté, qui décide de ce qu'il voit", async () => {
      service.listInscriptions.mockResolvedValue([]);

      await appeler("GET", "/tournois/t1/inscriptions?statut=WAITLISTED&take=10", {
        token: tokenAdmin,
      });

      expect(service.listInscriptions).toHaveBeenCalledWith(
        "t1",
        { statut: "WAITLISTED", take: 10 },
        expect.objectContaining({ role: "ADMIN" }) as unknown,
      );
    });

    it("refuse un statut inconnu et un take hors limites", async () => {
      expect((await appeler("GET", "/tournois/t1/inscriptions?statut=VIP")).status).toBe(400);
      expect((await appeler("GET", "/tournois/t1/inscriptions?take=1000")).status).toBe(400);
    });

    it("traduit un tournoi invisible en 404", async () => {
      service.listInscriptions.mockRejectedValue(new NotFoundException("absent"));

      expect((await appeler("GET", "/tournois/t1/inscriptions")).status).toBe(404);
    });
  });

  describe("authentification requise", () => {
    const routes: [string, string, unknown][] = [
      ["GET", "/tournois/t1/inscriptions/me", undefined],
      ["POST", "/tournois/t1/inscriptions", {}],
      ["DELETE", "/tournois/t1/inscriptions/me", undefined],
    ];

    it.each(routes)("%s %s répond 401 sans jeton", async (methode, chemin, corps) => {
      expect((await appeler(methode, chemin, { corps })).status).toBe(401);
    });

    it("n'appelle aucun service sans jeton", async () => {
      for (const [methode, chemin, corps] of routes) await appeler(methode, chemin, { corps });

      for (const mock of Object.values(service)) expect(mock).not.toHaveBeenCalled();
    });
  });

  describe("réservé à l'administrateur", () => {
    const routes: [string, string, unknown][] = [
      ["POST", "/tournois/t1/inscriptions/admin", { pseudo: "Neo" }],
      ["PATCH", "/tournois/t1/inscriptions/i1", { statut: "REJECTED" }],
    ];

    it.each(routes)("%s %s répond 401 sans jeton", async (methode, chemin, corps) => {
      expect((await appeler(methode, chemin, { corps })).status).toBe(401);
    });

    it.each(routes)("%s %s répond 403 à un joueur", async (methode, chemin, corps) => {
      expect((await appeler(methode, chemin, { token: tokenJoueur, corps })).status).toBe(403);
    });

    it("n'appelle aucun service quand l'accès est refusé", async () => {
      for (const [methode, chemin, corps] of routes) {
        await appeler(methode, chemin, { token: tokenJoueur, corps });
      }

      for (const mock of Object.values(service)) expect(mock).not.toHaveBeenCalled();
    });
  });

  describe("par un joueur connecté", () => {
    it("s'inscrit : 201, avec l'utilisateur du jeton", async () => {
      service.inscrire.mockResolvedValue({ id: "i1", statut: "CONFIRMED" });

      const reponse = await appeler("POST", "/tournois/t1/inscriptions", {
        token: tokenJoueur,
        corps: { champs: { pseudo_en_jeu: "Faker" } },
      });

      expect(reponse.status).toBe(201);
      expect(service.inscrire).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ role: "UTILISATEUR" }) as unknown,
        { champs: { pseudo_en_jeu: "Faker" } },
      );
    });

    it("peut s'inscrire sans corps de requête utile", async () => {
      service.inscrire.mockResolvedValue({ id: "i1" });

      const reponse = await appeler("POST", "/tournois/t1/inscriptions", {
        token: tokenJoueur,
        corps: {},
      });

      expect(reponse.status).toBe(201);
    });

    it("refuse un corps avec un réglage inconnu : on ne s'inscrit pas à la place d'un autre", async () => {
      const reponse = await appeler("POST", "/tournois/t1/inscriptions", {
        token: tokenJoueur,
        corps: { utilisateurId: "u-autre" },
      });

      expect(reponse.status).toBe(400);
      expect(service.inscrire).not.toHaveBeenCalled();
    });

    it("traduit un tournoi complet ou clos en 409", async () => {
      service.inscrire.mockRejectedValue(new ConflictException("closes"));

      const reponse = await appeler("POST", "/tournois/t1/inscriptions", {
        token: tokenJoueur,
        corps: {},
      });

      expect(reponse.status).toBe(409);
    });

    it("sert GET /me à getMine, pas à la liste", async () => {
      service.getMonInscription.mockResolvedValue({ id: "i1", positionListeAttente: null });

      const reponse = await appeler("GET", "/tournois/t1/inscriptions/me", {
        token: tokenJoueur,
      });

      expect(reponse.status).toBe(200);
      expect(service.getMonInscription).toHaveBeenCalledOnce();
      expect(service.listInscriptions).not.toHaveBeenCalled();
    });

    it("se désinscrit : 204 sans corps", async () => {
      service.seDesinscrire.mockResolvedValue(undefined);

      const reponse = await appeler("DELETE", "/tournois/t1/inscriptions/me", {
        token: tokenJoueur,
      });

      expect(reponse.status).toBe(204);
      expect(await reponse.text()).toBe("");
    });
  });

  describe("par un administrateur", () => {
    it("inscrit un compte : 201", async () => {
      service.inscrireParAdmin.mockResolvedValue({ id: "i1" });

      const reponse = await appeler("POST", "/tournois/t1/inscriptions/admin", {
        token: tokenAdmin,
        corps: { utilisateurId: "u-bob" },
      });

      expect(reponse.status).toBe(201);
      expect(service.inscrireParAdmin).toHaveBeenCalledWith("t1", { utilisateurId: "u-bob" });
    });

    it("inscrit un joueur sans compte à partir d'un pseudo", async () => {
      service.inscrireParAdmin.mockResolvedValue({ id: "i1" });

      const reponse = await appeler("POST", "/tournois/t1/inscriptions/admin", {
        token: tokenAdmin,
        corps: { pseudo: "  Neo  " },
      });

      expect(reponse.status).toBe(201);
      expect(service.inscrireParAdmin).toHaveBeenCalledWith("t1", { pseudo: "Neo" });
    });

    it.each([
      ["ni compte ni pseudo", {}],
      ["un compte et un pseudo à la fois", { utilisateurId: "u-bob", pseudo: "Neo" }],
      ["un pseudo vide", { pseudo: "   " }],
    ])("refuse %s avec une 400", async (_cas, corps) => {
      const reponse = await appeler("POST", "/tournois/t1/inscriptions/admin", {
        token: tokenAdmin,
        corps,
      });

      expect(reponse.status).toBe(400);
      expect(service.inscrireParAdmin).not.toHaveBeenCalled();
    });

    it("accepte ou refuse une inscription", async () => {
      service.decider.mockResolvedValue({ id: "i1" });

      const reponse = await appeler("PATCH", "/tournois/t1/inscriptions/i1", {
        token: tokenAdmin,
        corps: { statut: "CONFIRMED" },
      });

      expect(reponse.status).toBe(200);
      expect(service.decider).toHaveBeenCalledWith("t1", "i1", "CONFIRMED");
    });

    it.each(["PENDING", "WAITLISTED", "WITHDRAWN", "VIP"])(
      "refuse de décider %s : seuls CONFIRMED et REJECTED sont des décisions",
      async (statut) => {
        const reponse = await appeler("PATCH", "/tournois/t1/inscriptions/i1", {
          token: tokenAdmin,
          corps: { statut },
        });

        expect(reponse.status).toBe(400);
        expect(service.decider).not.toHaveBeenCalled();
      },
    );
  });
});
