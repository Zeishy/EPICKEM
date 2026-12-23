import { Test, TestingModule } from "@nestjs/testing";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Reflector } from "@nestjs/core";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { ExecutionContext, Type } from "@nestjs/common";
import { JeuController } from "../jeu.controller.js";
import { StatistiqueController } from "../statistique.controller.js";
import { JeuService } from "../jeu.service.js";
import { StatistiqueService } from "../statistique.service.js";
import { RolesGuard } from "../../auth/guards/index.js";
import { PUBLIC_KEY, ROLES_KEY } from "../../auth/decorators/index.js";
import type { AuthUser } from "../../auth/auth.types.js";

/**
 * Câblage des contrôleurs Jeu et Statistique avec le vrai RolesGuard : qui peut écrire,
 * quelles routes restent ouvertes aux visiteurs, et la traduction d'un `null` en 404.
 */
describe("JeuModule (intégration contrôleurs + garde de rôle)", () => {
  let moduleRef: TestingModule;
  let jeuController: JeuController;
  let rolesGuard: RolesGuard;
  let jeuService: { getJeuById: ReturnType<typeof vi.fn>; getJeuBySlug: ReturnType<typeof vi.fn> };

  const admin: AuthUser = { id: "a", email: "a@epickem.test", pseudo: "admin", role: "ADMIN" };
  const joueur: AuthUser = {
    id: "u",
    email: "u@epickem.test",
    pseudo: "joueur",
    role: "UTILISATEUR",
  };

  const handlerOf = <T>(controller: Type<T>, nom: keyof T): (() => unknown) =>
    (controller.prototype as Record<keyof T, () => unknown>)[nom];

  const contextOf = <T>(controller: Type<T>, nom: keyof T, user?: AuthUser): ExecutionContext =>
    ({
      getHandler: () => handlerOf(controller, nom),
      getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as unknown as ExecutionContext;

  const reflector = new Reflector();

  const ECRITURES_JEU = ["create", "update", "remove"] as const;
  const LECTURES_JEU = ["getBySlug", "getById", "list"] as const;
  const ECRITURES_STAT = ["create", "update", "remove"] as const;

  beforeEach(async () => {
    jeuService = { getJeuById: vi.fn(), getJeuBySlug: vi.fn() };
    moduleRef = await Test.createTestingModule({
      controllers: [JeuController, StatistiqueController],
      providers: [
        RolesGuard,
        Reflector,
        { provide: JeuService, useValue: jeuService },
        { provide: StatistiqueService, useValue: {} },
      ],
    }).compile();
    jeuController = moduleRef.get(JeuController);
    rolesGuard = moduleRef.get(RolesGuard);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  describe("décorateurs posés sur les routes", () => {
    it("réserve toute écriture sur les jeux aux ADMIN", () => {
      for (const nom of ECRITURES_JEU) {
        expect(
          reflector.getAllAndOverride(ROLES_KEY, [handlerOf(JeuController, nom), JeuController]),
        ).toStrictEqual(["ADMIN"]);
      }
    });

    it("réserve toute écriture sur les statistiques aux ADMIN", () => {
      for (const nom of ECRITURES_STAT) {
        expect(
          reflector.getAllAndOverride(ROLES_KEY, [
            handlerOf(StatistiqueController, nom),
            StatistiqueController,
          ]),
        ).toStrictEqual(["ADMIN"]);
      }
    });

    it("laisse la lecture publique, sans exigence de rôle", () => {
      for (const nom of LECTURES_JEU) {
        const cibles = [handlerOf(JeuController, nom), JeuController];
        expect(reflector.getAllAndOverride(PUBLIC_KEY, cibles)).toBe(true);
        expect(reflector.getAllAndOverride(ROLES_KEY, cibles)).toBeUndefined();
      }
      const cibles = [handlerOf(StatistiqueController, "list"), StatistiqueController];
      expect(reflector.getAllAndOverride(PUBLIC_KEY, cibles)).toBe(true);
    });

    it("n'ouvre au public aucune route d'écriture", () => {
      for (const nom of ECRITURES_JEU) {
        expect(
          reflector.getAllAndOverride(PUBLIC_KEY, [handlerOf(JeuController, nom), JeuController]),
        ).toBeUndefined();
      }
      for (const nom of ECRITURES_STAT) {
        expect(
          reflector.getAllAndOverride(PUBLIC_KEY, [
            handlerOf(StatistiqueController, nom),
            StatistiqueController,
          ]),
        ).toBeUndefined();
      }
    });

    it("déclare by-slug/:slug avant :id, sinon :id avale la route", () => {
      const methodes = Object.getOwnPropertyNames(JeuController.prototype);
      expect(methodes.indexOf("getBySlug")).toBeLessThan(methodes.indexOf("getById"));
    });
  });

  describe("RolesGuard sur les routes d'écriture", () => {
    it("laisse passer un ADMIN", () => {
      for (const nom of ECRITURES_JEU) {
        expect(rolesGuard.canActivate(contextOf(JeuController, nom, admin))).toBe(true);
      }
      for (const nom of ECRITURES_STAT) {
        expect(rolesGuard.canActivate(contextOf(StatistiqueController, nom, admin))).toBe(true);
      }
    });

    it("refuse un UTILISATEUR authentifié sur chaque route d'écriture", () => {
      for (const nom of ECRITURES_JEU) {
        expect(() => rolesGuard.canActivate(contextOf(JeuController, nom, joueur))).toThrow(
          ForbiddenException,
        );
      }
      for (const nom of ECRITURES_STAT) {
        expect(() => rolesGuard.canActivate(contextOf(StatistiqueController, nom, joueur))).toThrow(
          ForbiddenException,
        );
      }
    });

    it("refuse une requête sans utilisateur sur une route d'écriture", () => {
      expect(() => rolesGuard.canActivate(contextOf(JeuController, "create"))).toThrow(
        "Authentification requise pour cette route",
      );
    });

    it("laisse un visiteur anonyme lire", () => {
      expect(rolesGuard.canActivate(contextOf(JeuController, "list"))).toBe(true);
      expect(rolesGuard.canActivate(contextOf(StatistiqueController, "list"))).toBe(true);
    });
  });

  describe("traduction d'un jeu absent en 404", () => {
    it("par ID", async () => {
      jeuService.getJeuById.mockResolvedValue(null);
      await expect(jeuController.getById("nope")).rejects.toBeInstanceOf(NotFoundException);
    });

    it("par slug", async () => {
      jeuService.getJeuBySlug.mockResolvedValue(null);
      await expect(jeuController.getBySlug("nope")).rejects.toBeInstanceOf(NotFoundException);
    });

    it("renvoie le jeu trouvé", async () => {
      const jeu = { id: "j", statistiques: [] };
      jeuService.getJeuById.mockResolvedValue(jeu);
      await expect(jeuController.getById("j")).resolves.toBe(jeu);
    });
  });
});
