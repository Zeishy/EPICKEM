import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_GUARD } from "@nestjs/core";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { JeuController } from "../jeu.controller.js";
import { StatistiqueController } from "../statistique.controller.js";
import { JeuService } from "../jeu.service.js";
import { StatistiqueService } from "../statistique.service.js";
import { JwtAuthGuard, RolesGuard } from "../../auth/guards/index.js";
import { JwtStrategy } from "../../auth/strategies/index.js";
import { AllExceptionsFilter } from "../../common/filters/all-exceptions.filter.js";

/**
 * Le module Jeu servi en HTTP, avec les vrais guards globaux (authentification JWT puis rôle),
 * le vrai filtre d'exceptions et les vrais pipes de validation. Seuls les services sont
 * bouchonnés : ce que ces tests vérifient, c'est le contrat HTTP — codes de statut, routage,
 * qui passe et qui est refusé — que les tests de contrôleur appelés directement ne voient pas.
 */
describe("API des jeux (HTTP)", () => {
  let app: INestApplication;
  let base: string;
  let tokenAdmin: string;
  let tokenJoueur: string;

  const jeuService = {
    createJeu: vi.fn(),
    updateJeu: vi.fn(),
    deleteJeu: vi.fn(),
    getJeuById: vi.fn(),
    getJeuBySlug: vi.fn(),
    listJeux: vi.fn(),
  };
  const statistiqueService = {
    listStatistiques: vi.fn(),
    createStatistique: vi.fn(),
    updateStatistique: vi.fn(),
    deleteStatistique: vi.fn(),
  };

  beforeAll(async () => {
    vi.stubEnv("JWT_SECRET", "secret-de-test-secret-de-test");

    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: "secret-de-test-secret-de-test" })],
      controllers: [JeuController, StatistiqueController],
      providers: [
        JwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: JeuService, useValue: jeuService },
        { provide: StatistiqueService, useValue: statistiqueService },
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
    for (const mock of [...Object.values(jeuService), ...Object.values(statistiqueService)]) {
      mock.mockReset();
    }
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

  describe("lecture publique", () => {
    it("sert la liste sans jeton", async () => {
      jeuService.listJeux.mockResolvedValue([{ id: "j1", slug: "echecs" }]);

      const reponse = await appeler("GET", "/jeux");

      expect(reponse.status).toBe(200);
      expect(await reponse.json()).toStrictEqual([{ id: "j1", slug: "echecs" }]);
      expect(jeuService.listJeux).toHaveBeenCalledWith({ take: 20 });
    });

    it("transmet skip et take après les avoir convertis en nombres", async () => {
      jeuService.listJeux.mockResolvedValue([]);

      await appeler("GET", "/jeux?skip=5&take=10");

      expect(jeuService.listJeux).toHaveBeenCalledWith({ skip: 5, take: 10 });
    });

    it("refuse un take hors limites avec une 400", async () => {
      const reponse = await appeler("GET", "/jeux?take=500");

      expect(reponse.status).toBe(400);
      expect(jeuService.listJeux).not.toHaveBeenCalled();
    });

    it("route /jeux/by-slug/:slug vers la recherche par slug, pas vers :id", async () => {
      jeuService.getJeuBySlug.mockResolvedValue({ id: "j1", slug: "echecs", statistiques: [] });

      const reponse = await appeler("GET", "/jeux/by-slug/echecs");

      expect(reponse.status).toBe(200);
      expect(jeuService.getJeuBySlug).toHaveBeenCalledWith("echecs");
      expect(jeuService.getJeuById).not.toHaveBeenCalled();
    });

    it("répond 404 pour un jeu inconnu", async () => {
      jeuService.getJeuById.mockResolvedValue(null);

      expect((await appeler("GET", "/jeux/inconnu")).status).toBe(404);
    });

    it("sert les statistiques d'un jeu sans jeton, et 404 si le jeu n'existe pas", async () => {
      statistiqueService.listStatistiques.mockResolvedValueOnce([{ id: "s1", cle: "kills" }]);
      expect((await appeler("GET", "/jeux/j1/statistiques")).status).toBe(200);

      statistiqueService.listStatistiques.mockRejectedValueOnce(new NotFoundException("absent"));
      expect((await appeler("GET", "/jeux/nope/statistiques")).status).toBe(404);
    });
  });

  describe("écriture réservée à l'administrateur", () => {
    const ecritures: [string, string, unknown][] = [
      ["POST", "/jeux", { slug: "echecs", nom: "Échecs" }],
      ["PATCH", "/jeux/j1", { nom: "Autre" }],
      ["DELETE", "/jeux/j1", undefined],
      ["POST", "/jeux/j1/statistiques", { cle: "kills", libelle: "Kills", type: "ENTIER" }],
      ["PATCH", "/jeux/j1/statistiques/s1", { libelle: "Autre" }],
      ["DELETE", "/jeux/j1/statistiques/s1", undefined],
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

      for (const mock of [...Object.values(jeuService), ...Object.values(statistiqueService)]) {
        expect(mock).not.toHaveBeenCalled();
      }
    });
  });

  describe("écriture par un administrateur", () => {
    it("crée un jeu : 201", async () => {
      jeuService.createJeu.mockResolvedValue({ id: "j1", slug: "echecs", nom: "Échecs" });

      const reponse = await appeler("POST", "/jeux", {
        token: tokenAdmin,
        corps: { slug: "echecs", nom: "Échecs" },
      });

      expect(reponse.status).toBe(201);
      expect(jeuService.createJeu).toHaveBeenCalledWith({ slug: "echecs", nom: "Échecs" });
    });

    it("refuse un corps invalide avec une 400 qui nomme le champ fautif", async () => {
      const reponse = await appeler("POST", "/jeux", {
        token: tokenAdmin,
        corps: { slug: "Mauvais Slug", nom: "x" },
      });

      expect(reponse.status).toBe(400);
      expect(JSON.stringify(await reponse.json())).toContain("slug");
      expect(jeuService.createJeu).not.toHaveBeenCalled();
    });

    it("traduit un slug déjà pris en 409", async () => {
      jeuService.createJeu.mockRejectedValue(new ConflictException("existe déjà"));

      const reponse = await appeler("POST", "/jeux", {
        token: tokenAdmin,
        corps: { slug: "echecs", nom: "Échecs" },
      });

      expect(reponse.status).toBe(409);
    });

    it("supprime un jeu : 204 sans corps", async () => {
      jeuService.deleteJeu.mockResolvedValue(undefined);

      const reponse = await appeler("DELETE", "/jeux/j1", { token: tokenAdmin });

      expect(reponse.status).toBe(204);
      expect(await reponse.text()).toBe("");
    });

    it("refuse une LISTE sans choix, avec une 400", async () => {
      const reponse = await appeler("POST", "/jeux/j1/statistiques", {
        token: tokenAdmin,
        corps: { cle: "carte", libelle: "Carte", type: "LISTE" },
      });

      expect(reponse.status).toBe(400);
      expect(statistiqueService.createStatistique).not.toHaveBeenCalled();
    });

    it("refuse de modifier le type d'une statistique, avec une 400", async () => {
      const reponse = await appeler("PATCH", "/jeux/j1/statistiques/s1", {
        token: tokenAdmin,
        corps: { type: "ENTIER" },
      });

      expect(reponse.status).toBe(400);
      expect(statistiqueService.updateStatistique).not.toHaveBeenCalled();
    });

    it("déclare une statistique avec l'ID du jeu pris dans l'URL", async () => {
      statistiqueService.createStatistique.mockResolvedValue({ id: "s1" });

      const reponse = await appeler("POST", "/jeux/j1/statistiques", {
        token: tokenAdmin,
        corps: { cle: "carte", libelle: "Carte", type: "LISTE", options: ["Marais", "Canyon"] },
      });

      expect(reponse.status).toBe(201);
      expect(statistiqueService.createStatistique).toHaveBeenCalledWith("j1", {
        cle: "carte",
        libelle: "Carte",
        type: "LISTE",
        options: ["Marais", "Canyon"],
      });
    });
  });
});
