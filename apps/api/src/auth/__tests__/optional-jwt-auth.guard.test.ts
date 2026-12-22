import type { ExecutionContext, Type } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { OptionalJwtAuthGuard } from "../guards/optional-jwt-auth.guard.js";
import { Public } from "../decorators/index.js";
import type { AuthUser } from "../auth.types.js";

class RoutesTest {
  @Public()
  ouverte(this: void) {}

  protegee(this: void) {}
}

function contexte(methode: (...args: never[]) => unknown): ExecutionContext {
  return {
    getHandler: () => methode,
    getClass: () => RoutesTest as unknown as Type,
  } as unknown as ExecutionContext;
}

const utilisateur: AuthUser = {
  id: "u1",
  email: "u1@example.test",
  pseudo: "u1",
  role: "UTILISATEUR",
};

describe("OptionalJwtAuthGuard", () => {
  const guard = new OptionalJwtAuthGuard(new Reflector());

  it("renseigne l'utilisateur quand un jeton valide est présenté", () => {
    expect(
      guard.handleRequest(
        null,
        utilisateur,
        null,
        contexte(RoutesTest.prototype.ouverte),
        undefined,
      ),
    ).toEqual(utilisateur);
  });

  it("laisse passer sans utilisateur quand il n'y a pas de jeton", () => {
    expect(
      guard.handleRequest(null, false, null, contexte(RoutesTest.prototype.ouverte), undefined),
    ).toBeUndefined();
  });

  it("traite un jeton expiré comme une absence de jeton", () => {
    expect(
      guard.handleRequest(
        new Error("jwt expired"),
        false,
        null,
        contexte(RoutesTest.prototype.ouverte),
        undefined,
      ),
    ).toBeUndefined();
  });

  /**
   * C'est ce qui le distingue de `JwtAuthGuard` : il ne refuse jamais, même sur une route que
   * rien ne marque comme publique. La protection d'une telle route vient alors du guard global,
   * qui s'exécute avant lui.
   */
  it("ne refuse pas non plus sur une route non marquée @Public()", () => {
    expect(
      guard.handleRequest(null, false, null, contexte(RoutesTest.prototype.protegee), undefined),
    ).toBeUndefined();
  });
});
