import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_GUARD } from "@nestjs/core";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { EtapeController } from "../etape.controller.js";
import { EtapeService } from "../etape.service.js";
import { JwtAuthGuard, RolesGuard } from "../../auth/guards/index.js";
import { JwtStrategy } from "../../auth/strategies/index.js";
import { AllExceptionsFilter } from "../../common/filters/all-exceptions.filter.js";

/**
 * Les routes d'étapes servies en HTTP, avec les vrais guards globaux (JWT puis rôle), le vrai
 * filtre d'exceptions et les vrais pipes de validation. Seul le service est bouchonné : on vérifie
 * le contrat HTTP (statuts, validation, droits), pas la persistance.
 */
describe("API des étapes (HTTP)", () => {
  let app: INestApplication;
  let base: string;
  let tokenAdmin: string;
  let tokenJoueur: string;

  const etapeService = {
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
      controllers: [EtapeController],
      providers: [
        JwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: EtapeService, useValue: etapeService },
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
    for (const mock of Object.values(etapeService)) mock.mockReset();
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

  const poules = {
    nom: "Poules",
    type: "GROUP_STAGE",
    format: "GROUP_STAGE",
    config: { poules: 4 },
  };

  describe("lecture", () => {
    it("sert la liste sans jeton, sans utilisateur", async () => {
      etapeService.listEtapes.mockResolvedValue([{ id: "e1", ordre: 1 }]);

      const reponse = await appeler("GET", "/tournois/t1/etapes");

      expect(reponse.status).toBe(200);
      expect(etapeService.listEtapes).toHaveBeenCalledWith("t1", undefined);
    });

    it("transmet l'utilisateur connecté, pour que la visibilité du tournoi s'applique", async () => {
      etapeService.listEtapes.mockResolvedValue([]);

      await appeler("GET", "/tournois/t1/etapes", { token: tokenAdmin });

      expect(etapeService.listEtapes).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ role: "ADMIN" }) as unknown,
      );
    });

    it("traduit un tournoi invisible en 404", async () => {
      etapeService.listEtapes.mockRejectedValue(new NotFoundException("absent"));

      expect((await appeler("GET", "/tournois/t1/etapes")).status).toBe(404);
    });
  });

  describe("écriture réservée à l'administrateur", () => {
    const ecritures: [string, string, unknown][] = [
      ["POST", "/tournois/t1/etapes", poules],
      ["PATCH", "/tournois/t1/etapes/e1", { nom: "Autre" }],
      ["PUT", "/tournois/t1/etapes/ordre", { ordre: ["e1"] }],
      ["DELETE", "/tournois/t1/etapes/e1", undefined],
      ["GET", "/tournois/t1/etapes/verification", undefined],
    ];

    it.each(ecritures)("%s %s répond 401 sans jeton", async (methode, chemin, corps) => {
      expect((await appeler(methode, chemin, { corps })).status).toBe(401);
    });

    it.each(ecritures)(
      "%s %s répond 403 à un utilisateur non admin",
      async (methode, chemin, corps) => {
        expect((await appeler(methode, chemin, { token: tokenJoueur, corps })).status).toBe(403);
      },
    );

    it("n'appelle aucun service quand l'accès est refusé", async () => {
      for (const [methode, chemin, corps] of ecritures) {
        await appeler(methode, chemin, { token: tokenJoueur, corps });
      }

      for (const mock of Object.values(etapeService)) expect(mock).not.toHaveBeenCalled();
    });
  });

  describe("par un administrateur", () => {
    it("ajoute une étape : 201, avec la configuration validée et complétée", async () => {
      etapeService.createEtape.mockResolvedValue({ id: "e1" });

      const reponse = await appeler("POST", "/tournois/t1/etapes", {
        token: tokenAdmin,
        corps: poules,
      });

      expect(reponse.status).toBe(201);
      expect(etapeService.createEtape).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({
          format: "GROUP_STAGE",
          config: expect.objectContaining({
            poules: 4,
            bareme: { victoire: 3, nul: 1, defaite: 0 },
          }) as unknown,
        }) as unknown,
      );
    });

    it("refuse une configuration qui ne va pas avec le format, avec une 400 qui nomme le champ", async () => {
      const reponse = await appeler("POST", "/tournois/t1/etapes", {
        token: tokenAdmin,
        corps: { ...poules, config: { petiteFinale: true } },
      });

      expect(reponse.status).toBe(400);
      expect(JSON.stringify(await reponse.json())).toContain("config");
      expect(etapeService.createEtape).not.toHaveBeenCalled();
    });

    it("refuse un BO invalide", async () => {
      const reponse = await appeler("POST", "/tournois/t1/etapes", {
        token: tokenAdmin,
        corps: {
          nom: "Playoffs",
          type: "PLAYOFF",
          format: "SINGLE_ELIMINATION",
          config: { bestOf: { defaut: 4 } },
        },
      });

      expect(reponse.status).toBe(400);
    });

    it("traduit un tournoi lancé en 409", async () => {
      etapeService.createEtape.mockRejectedValue(new ConflictException("lancé"));

      const reponse = await appeler("POST", "/tournois/t1/etapes", {
        token: tokenAdmin,
        corps: poules,
      });

      expect(reponse.status).toBe(409);
    });

    it("modifie une étape en gardant l'ID du tournoi et celui de l'étape pris dans l'URL", async () => {
      etapeService.updateEtape.mockResolvedValue({ id: "e1" });

      const reponse = await appeler("PATCH", "/tournois/t1/etapes/e1", {
        token: tokenAdmin,
        corps: { nom: "Phase 1" },
      });

      expect(reponse.status).toBe(200);
      expect(etapeService.updateEtape).toHaveBeenCalledWith("t1", "e1", { nom: "Phase 1" });
    });

    it("refuse de changer le format sans fournir la configuration", async () => {
      const reponse = await appeler("PATCH", "/tournois/t1/etapes/e1", {
        token: tokenAdmin,
        corps: { format: "SWISS" },
      });

      expect(reponse.status).toBe(400);
      expect(etapeService.updateEtape).not.toHaveBeenCalled();
    });

    it("réordonne : PUT /ordre atteint le réordonnancement, pas la modification d'une étape « ordre »", async () => {
      etapeService.reorderEtapes.mockResolvedValue([]);

      const reponse = await appeler("PUT", "/tournois/t1/etapes/ordre", {
        token: tokenAdmin,
        corps: { ordre: ["e2", "e1"] },
      });

      expect(reponse.status).toBe(200);
      expect(etapeService.reorderEtapes).toHaveBeenCalledWith("t1", ["e2", "e1"]);
    });

    it("refuse un réordonnancement avec un identifiant en double", async () => {
      const reponse = await appeler("PUT", "/tournois/t1/etapes/ordre", {
        token: tokenAdmin,
        corps: { ordre: ["e1", "e1"] },
      });

      expect(reponse.status).toBe(400);
    });

    it("supprime une étape : 204 sans corps", async () => {
      etapeService.deleteEtape.mockResolvedValue(undefined);

      const reponse = await appeler("DELETE", "/tournois/t1/etapes/e1", { token: tokenAdmin });

      expect(reponse.status).toBe(204);
      expect(await reponse.text()).toBe("");
      expect(etapeService.deleteEtape).toHaveBeenCalledWith("t1", "e1");
    });

    it("sert la vérification : GET /verification n'est pas capté par une route d'étape", async () => {
      etapeService.verifier.mockResolvedValue({ pret: true, problemes: [] });

      const reponse = await appeler("GET", "/tournois/t1/etapes/verification?participants=16", {
        token: tokenAdmin,
      });

      expect(reponse.status).toBe(200);
      expect(await reponse.json()).toStrictEqual({ pret: true, problemes: [] });
      expect(etapeService.verifier).toHaveBeenCalledWith("t1", 16);
    });

    it("convertit participants en nombre, et le laisse absent quand il n'est pas donné", async () => {
      etapeService.verifier.mockResolvedValue({ pret: true, problemes: [] });

      await appeler("GET", "/tournois/t1/etapes/verification", { token: tokenAdmin });

      expect(etapeService.verifier).toHaveBeenCalledWith("t1", undefined);
    });

    it("refuse un nombre de participants négatif", async () => {
      const reponse = await appeler("GET", "/tournois/t1/etapes/verification?participants=-3", {
        token: tokenAdmin,
      });

      expect(reponse.status).toBe(400);
    });
  });
});
