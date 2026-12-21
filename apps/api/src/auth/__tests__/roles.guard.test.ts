import { ForbiddenException } from "@nestjs/common";
import type { ExecutionContext, Type } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Role } from "@prisma/client";
import { RolesGuard } from "../guards/roles.guard.js";
import { Roles } from "../decorators/index.js";
import type { AuthUser, Role as RoleLocal } from "../auth.types.js";

/** Vrai seulement si les deux types décrivent exactement le même ensemble de valeurs. */
type Identiques<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** Routes de test : le décorateur y pose ses métadonnées, comme sur un vrai contrôleur. */
class RoutesTest {
  @Roles(Role.ADMIN)
  reserveeAdmin(this: void) {}

  @Roles(Role.ADMIN, Role.UTILISATEUR)
  deuxRoles(this: void) {}

  sansRole(this: void) {}
}

/** Contrôleur entier réservé à l'admin, avec une méthode qui rouvre la route. */
@Roles(Role.ADMIN)
class ControleurAdmin {
  heritee(this: void) {}

  @Roles(Role.UTILISATEUR)
  redefinie(this: void) {}
}

const utilisateur = (role: Role): AuthUser => ({
  id: "u1",
  email: "u1@example.test",
  pseudo: "u1",
  role,
});

function contexte(
  classe: object,
  methode: (...args: never[]) => unknown,
  user?: AuthUser,
): ExecutionContext {
  return {
    getHandler: () => methode,
    getClass: () => classe as Type,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

/**
 * `auth.types.ts` redéclare les rôles au lieu d'importer l'enum Prisma, pour que `src/` compile
 * sans client généré. C'est ici qu'on s'assure que les deux ne divergent pas : ce fichier est
 * exclu du build, donc il ne tourne que là où le client Prisma existe.
 */
describe("Alignement avec l'enum Prisma", () => {
  it("déclare exactement les mêmes rôles que Prisma", () => {
    const alignes: Identiques<RoleLocal, Role> = true;

    expect(alignes).toBe(true);
    expect(Object.keys(Role).sort()).toEqual(["ADMIN", "UTILISATEUR"]);
  });
});

describe("RolesGuard", () => {
  const guard = new RolesGuard(new Reflector());

  it("laisse passer une route sans @Roles pour tout utilisateur connecté", () => {
    const ctx = contexte(RoutesTest, RoutesTest.prototype.sansRole, utilisateur(Role.UTILISATEUR));

    expect(guard.canActivate(ctx)).toBe(true);
  });

  it("laisse passer l'administrateur sur une route réservée", () => {
    const ctx = contexte(RoutesTest, RoutesTest.prototype.reserveeAdmin, utilisateur(Role.ADMIN));

    expect(guard.canActivate(ctx)).toBe(true);
  });

  it("refuse un rôle non autorisé sur une route réservée", () => {
    const ctx = contexte(
      RoutesTest,
      RoutesTest.prototype.reserveeAdmin,
      utilisateur(Role.UTILISATEUR),
    );

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx)).toThrow("Rôle insuffisant");
  });

  it("accepte chacun des rôles listés", () => {
    for (const role of [Role.ADMIN, Role.UTILISATEUR]) {
      const ctx = contexte(RoutesTest, RoutesTest.prototype.deuxRoles, utilisateur(role));

      expect(guard.canActivate(ctx)).toBe(true);
    }
  });

  it("refuse quand la requête ne porte aucun utilisateur", () => {
    const ctx = contexte(RoutesTest, RoutesTest.prototype.reserveeAdmin);

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx)).toThrow("Authentification requise");
  });

  describe("@Roles posé sur la classe", () => {
    it("vaut pour ses routes qui n'en déclarent pas", () => {
      const admin = contexte(
        ControleurAdmin,
        ControleurAdmin.prototype.heritee,
        utilisateur(Role.ADMIN),
      );
      const simple = contexte(
        ControleurAdmin,
        ControleurAdmin.prototype.heritee,
        utilisateur(Role.UTILISATEUR),
      );

      expect(guard.canActivate(admin)).toBe(true);
      expect(() => guard.canActivate(simple)).toThrow(ForbiddenException);
    });

    it("est remplacé par celui de la méthode", () => {
      const simple = contexte(
        ControleurAdmin,
        ControleurAdmin.prototype.redefinie,
        utilisateur(Role.UTILISATEUR),
      );
      const admin = contexte(
        ControleurAdmin,
        ControleurAdmin.prototype.redefinie,
        utilisateur(Role.ADMIN),
      );

      expect(guard.canActivate(simple)).toBe(true);
      expect(() => guard.canActivate(admin)).toThrow(ForbiddenException);
    });
  });
});
