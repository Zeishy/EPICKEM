import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_GUARD } from "@nestjs/core";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { ResultatController } from "../resultat.controller.js";
import { ResultatService } from "../resultat.service.js";
import { JwtAuthGuard, RolesGuard } from "../../auth/guards/index.js";
import { JwtStrategy } from "../../auth/strategies/index.js";
import { AllExceptionsFilter } from "../../common/filters/all-exceptions.filter.js";

/**
 * Les routes de résultats servies en HTTP, avec les vrais guards globaux (JWT puis rôle), le vrai
 * filtre d'exceptions et les vrais pipes. Seul le service est bouchonné : on vérifie le contrat
 * HTTP (qui a le droit, quelle validation, quels statuts).
 */
describe("API des résultats (HTTP)", () => {
  let app: INestApplication;
  let base: string;
  let tokenAdmin: string;
  let tokenJoueur: string;

  const service = { saisirManche: vi.fn(), getMatch: vi.fn() };

  beforeAll(async () => {
    vi.stubEnv("JWT_SECRET", "secret-de-test-secret-de-test");

    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: "secret-de-test-secret-de-test" })],
      controllers: [ResultatController],
      providers: [
        JwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: ResultatService, useValue: service },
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
    service.saisirManche.mockReset();
    service.getMatch.mockReset();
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

  const saisie = {
    resultats: [
      { participantId: "p1", placement: 1 },
      { participantId: "p2", placement: 2 },
    ],
  };

  describe("lecture d'un match", () => {
    it("est publique : sans jeton, sans utilisateur", async () => {
      service.getMatch.mockResolvedValue({ id: "m1" });

      const reponse = await appeler("GET", "/matchs/m1");

      expect(reponse.status).toBe(200);
      expect(service.getMatch).toHaveBeenCalledWith("m1", undefined);
    });

    it("transmet l'utilisateur connecté, qui décide de la visibilité", async () => {
      service.getMatch.mockResolvedValue({ id: "m1" });

      await appeler("GET", "/matchs/m1", { token: tokenAdmin });

      expect(service.getMatch).toHaveBeenCalledWith(
        "m1",
        expect.objectContaining({ role: "ADMIN" }) as unknown,
      );
    });

    it("traduit un match invisible ou inconnu en 404", async () => {
      service.getMatch.mockRejectedValue(new NotFoundException("absent"));

      expect((await appeler("GET", "/matchs/m1")).status).toBe(404);
    });
  });

  describe("saisie réservée à l'administrateur", () => {
    it("répond 401 sans jeton", async () => {
      expect((await appeler("PUT", "/matchs/m1/manches/1", { corps: saisie })).status).toBe(401);
    });

    it("répond 403 à un joueur, sans rien enregistrer", async () => {
      const reponse = await appeler("PUT", "/matchs/m1/manches/1", {
        token: tokenJoueur,
        corps: saisie,
      });

      expect(reponse.status).toBe(403);
      expect(service.saisirManche).not.toHaveBeenCalled();
    });
  });

  describe("saisie par un administrateur", () => {
    it("enregistre la manche : le match, le numéro et l'auteur viennent de l'URL et du jeton", async () => {
      service.saisirManche.mockResolvedValue({ matchId: "m1", numero: 2 });

      const reponse = await appeler("PUT", "/matchs/m1/manches/2", {
        token: tokenAdmin,
        corps: saisie,
      });

      expect(reponse.status).toBe(200);
      expect(service.saisirManche).toHaveBeenCalledWith(
        "m1",
        2,
        { ...saisie, statistiques: [] },
        expect.objectContaining({ role: "ADMIN" }) as unknown,
      );
    });

    it("transmet les statistiques et la raison d'une correction", async () => {
      service.saisirManche.mockResolvedValue({});

      await appeler("PUT", "/matchs/m1/manches/1", {
        token: tokenAdmin,
        corps: {
          ...saisie,
          statistiques: [{ cle: "carte", valeur: "Marais" }],
          raison: "erreur de saisie",
        },
      });

      expect(service.saisirManche).toHaveBeenCalledWith(
        "m1",
        1,
        expect.objectContaining({
          statistiques: [{ cle: "carte", valeur: "Marais" }],
          raison: "erreur de saisie",
        }) as unknown,
        expect.anything(),
      );
    });

    it.each([
      ["un seul participant", { resultats: [{ participantId: "p1", placement: 1 }] }],
      [
        "une place à zéro",
        {
          resultats: [
            { participantId: "p1", placement: 0 },
            { participantId: "p2", placement: 1 },
          ],
        },
      ],
      ["un réglage inconnu", { ...saisie, graine: "x" }],
      ["une raison trop courte", { ...saisie, raison: "ok" }],
      ["une statistique sans clé", { ...saisie, statistiques: [{ valeur: 3 }] }],
      [
        "une valeur de statistique qui est un objet",
        { ...saisie, statistiques: [{ cle: "carte", valeur: {} }] },
      ],
    ])("refuse %s avec une 400", async (_cas, corps) => {
      const reponse = await appeler("PUT", "/matchs/m1/manches/1", { token: tokenAdmin, corps });

      expect(reponse.status).toBe(400);
      expect(service.saisirManche).not.toHaveBeenCalled();
    });

    it.each(["0", "100", "abc", "-1", "1.5"])("refuse le numéro de manche %s", async (numero) => {
      const reponse = await appeler("PUT", `/matchs/m1/manches/${numero}`, {
        token: tokenAdmin,
        corps: saisie,
      });

      expect(reponse.status).toBe(400);
      expect(service.saisirManche).not.toHaveBeenCalled();
    });

    it("traduit un refus de la saisie en 409", async () => {
      service.saisirManche.mockRejectedValue(new ConflictException("déjà décidé"));

      const reponse = await appeler("PUT", "/matchs/m1/manches/3", {
        token: tokenAdmin,
        corps: saisie,
      });

      expect(reponse.status).toBe(409);
    });

    it("traduit un match inconnu en 404", async () => {
      service.saisirManche.mockRejectedValue(new NotFoundException("absent"));

      expect(
        (await appeler("PUT", "/matchs/nope/manches/1", { token: tokenAdmin, corps: saisie }))
          .status,
      ).toBe(404);
    });
  });
});
