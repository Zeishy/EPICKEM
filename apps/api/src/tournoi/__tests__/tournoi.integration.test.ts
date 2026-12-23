import { Test, TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { Reflector } from "@nestjs/core";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import type { Request as ExpressRequest } from "express";
import type { Tournoi } from "@prisma/client";
import { TournoiController } from "../tournoi.controller.js";
import { TournoiService } from "../tournoi.service.js";
import { RolesGuard } from "../../auth/guards/index.js";
import { PUBLIC_KEY, ROLES_KEY } from "../../auth/decorators/index.js";
import type { AuthUser } from "../../auth/auth.types.js";
import type { CreateTournoiInput, UpdateTournoiInput } from "../tournoi.schemas.js";

/**
 * Tests d'intégration du module Tournoi : le contrôleur câblé par Nest, avec le vrai
 * RolesGuard et le vrai Reflector, et un TournoiService bouchonné.
 *
 * Ils couvrent ce que les tests de service ne peuvent pas voir, parce qu'ils l'appellent
 * directement : qui a le droit d'écrire, quelles routes restent ouvertes aux visiteurs,
 * et la traduction d'un `null` du service en 404.
 */
describe("TournoiModule (intégration contrôleur + garde de rôle)", () => {
  let moduleRef: TestingModule;
  let controller: TournoiController;
  let rolesGuard: RolesGuard;
  let service: {
    createTournoi: ReturnType<typeof vi.fn>;
    updateTournoi: ReturnType<typeof vi.fn>;
    getTournoiById: ReturnType<typeof vi.fn>;
    getTournoiBySlug: ReturnType<typeof vi.fn>;
    listTournois: ReturnType<typeof vi.fn>;
  };

  const admin: AuthUser = {
    id: "admin-1",
    email: "admin@epickem.test",
    pseudo: "admin",
    role: "ADMIN",
  };
  const joueur: AuthUser = {
    id: "user-1",
    email: "joueur@epickem.test",
    pseudo: "joueur",
    role: "UTILISATEUR",
  };

  const tournoi = { id: "tournoi-1", nom: "Coupe de test" } as unknown as Tournoi;

  /** Les handlers du contrôleur, désignés par leur nom pour ne pas détacher la méthode. */
  const handlerOf = (nom: keyof TournoiController): (() => unknown) =>
    (TournoiController.prototype as unknown as Record<keyof TournoiController, () => unknown>)[nom];

  /** Requête Express réduite à ce que lisent les handlers. */
  const requestOf = (user?: AuthUser): ExpressRequest => ({ user }) as unknown as ExpressRequest;

  /** Contexte d'exécution Nest pointant sur un handler précis du contrôleur. */
  const contextOf = (nom: keyof TournoiController, user?: AuthUser): ExecutionContext =>
    ({
      getHandler: () => handlerOf(nom),
      getClass: () => TournoiController,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as unknown as ExecutionContext;

  beforeEach(async () => {
    service = {
      createTournoi: vi.fn(),
      updateTournoi: vi.fn(),
      getTournoiById: vi.fn(),
      getTournoiBySlug: vi.fn(),
      listTournois: vi.fn(),
    };

    moduleRef = await Test.createTestingModule({
      controllers: [TournoiController],
      providers: [RolesGuard, Reflector, { provide: TournoiService, useValue: service }],
    }).compile();

    controller = moduleRef.get(TournoiController);
    rolesGuard = moduleRef.get(RolesGuard);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  describe("Décorateurs posés sur les routes", () => {
    const reflector = new Reflector();

    it("réserve la création et la modification aux ADMIN", () => {
      for (const nom of ["create", "update"] as const) {
        expect(
          reflector.getAllAndOverride(ROLES_KEY, [handlerOf(nom), TournoiController]),
        ).toStrictEqual(["ADMIN"]);
      }
    });

    it("laisse les trois routes de lecture publiques, sans exigence de rôle", () => {
      for (const nom of ["getBySlug", "getById", "list"] as const) {
        expect(reflector.getAllAndOverride(PUBLIC_KEY, [handlerOf(nom), TournoiController])).toBe(
          true,
        );
        expect(
          reflector.getAllAndOverride(ROLES_KEY, [handlerOf(nom), TournoiController]),
        ).toBeUndefined();
      }
    });

    it("déclare by-slug/:slug avant :id, sinon :id avale la route", () => {
      // Nest enregistre les routes dans l'ordre des méthodes du prototype : `:id` déclaré
      // en premier capterait `/tournois/by-slug/xxx` avec id = "by-slug".
      const methodes = Object.getOwnPropertyNames(TournoiController.prototype);

      expect(methodes.indexOf("getBySlug")).toBeLessThan(methodes.indexOf("getById"));
    });
  });

  describe("RolesGuard sur les routes d'écriture", () => {
    it("laisse passer un ADMIN", () => {
      expect(rolesGuard.canActivate(contextOf("create", admin))).toBe(true);
      expect(rolesGuard.canActivate(contextOf("update", admin))).toBe(true);
    });

    it("refuse un UTILISATEUR authentifié", () => {
      expect(() => rolesGuard.canActivate(contextOf("create", joueur))).toThrow(ForbiddenException);
      expect(() => rolesGuard.canActivate(contextOf("update", joueur))).toThrow(
        "Rôle insuffisant pour cette action",
      );
    });

    it("refuse une requête sans utilisateur", () => {
      expect(() => rolesGuard.canActivate(contextOf("create"))).toThrow(
        "Authentification requise pour cette route",
      );
    });

    it("laisse passer un visiteur anonyme sur les routes de lecture", () => {
      expect(rolesGuard.canActivate(contextOf("list"))).toBe(true);
      expect(rolesGuard.canActivate(contextOf("getById"))).toBe(true);
    });
  });

  describe("Délégation au service", () => {
    it("crée en transmettant l'identifiant de l'appelant", async () => {
      const input = { nom: "Coupe de test" } as unknown as CreateTournoiInput;
      service.createTournoi.mockResolvedValue(tournoi);

      await expect(controller.create(input, requestOf(admin))).resolves.toBe(tournoi);
      expect(service.createTournoi).toHaveBeenCalledWith(input, admin.id);
    });

    it("modifie en transmettant l'identifiant du tournoi et de l'appelant", async () => {
      const input = { nom: "Nouveau nom" } as unknown as UpdateTournoiInput;
      service.updateTournoi.mockResolvedValue(tournoi);

      await expect(controller.update("tournoi-1", input, requestOf(admin))).resolves.toBe(tournoi);
      expect(service.updateTournoi).toHaveBeenCalledWith("tournoi-1", input, admin.id);
    });

    it("transmet l'utilisateur courant aux lectures, pour la règle de visibilité", async () => {
      service.getTournoiById.mockResolvedValue(tournoi);
      service.listTournois.mockResolvedValue([tournoi]);

      await controller.getById("tournoi-1", requestOf(admin));
      expect(service.getTournoiById).toHaveBeenCalledWith("tournoi-1", admin);

      await controller.list({ take: 20 }, requestOf(undefined));
      expect(service.listTournois).toHaveBeenCalledWith({ take: 20 }, undefined);
    });
  });

  describe("Traduction en 404", () => {
    it("transforme un null du service en NotFoundException, par id et par slug", async () => {
      service.getTournoiById.mockResolvedValue(null);
      service.getTournoiBySlug.mockResolvedValue(null);

      await expect(controller.getById("inconnu", requestOf(joueur))).rejects.toThrow(
        NotFoundException,
      );
      await expect(controller.getBySlug("inconnu", requestOf(joueur))).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
