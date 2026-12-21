import type { ExecutionContext, Type } from "@nestjs/common";
import { APP_GUARD, Reflector } from "@nestjs/core";
import { JwtAuthGuard } from "../guards/jwt-auth.guard.js";
import { RolesGuard } from "../guards/roles.guard.js";
import { Public } from "../decorators/index.js";
import { AppModule } from "../../app.module.js";

class RoutesTest {
  @Public()
  ouverte(this: void) {}

  protegee(this: void) {}
}

@Public()
class ControleurOuvert {
  heritee(this: void) {}
}

function contexte(classe: object, methode: (...args: never[]) => unknown): ExecutionContext {
  return {
    getHandler: () => methode,
    getClass: () => classe as Type,
  } as unknown as ExecutionContext;
}

describe("JwtAuthGuard", () => {
  const guard = new JwtAuthGuard(new Reflector());
  /** La classe produite par `AuthGuard("jwt")`, dont `canActivate` parle à Passport. */
  const parent = Object.getPrototypeOf(JwtAuthGuard.prototype) as {
    canActivate: (ctx: ExecutionContext) => boolean;
  };

  it("ouvre une route marquée @Public() sans passer par Passport", () => {
    const passport = vi.spyOn(parent, "canActivate");

    expect(guard.canActivate(contexte(RoutesTest, RoutesTest.prototype.ouverte))).toBe(true);
    expect(passport).not.toHaveBeenCalled();

    passport.mockRestore();
  });

  it("ouvre les routes d'une classe marquée @Public()", () => {
    const passport = vi.spyOn(parent, "canActivate");

    expect(guard.canActivate(contexte(ControleurOuvert, ControleurOuvert.prototype.heritee))).toBe(
      true,
    );
    expect(passport).not.toHaveBeenCalled();

    passport.mockRestore();
  });

  it("délègue à Passport sur une route non marquée", () => {
    const passport = vi.spyOn(parent, "canActivate").mockReturnValue(true);

    expect(guard.canActivate(contexte(RoutesTest, RoutesTest.prototype.protegee))).toBe(true);
    expect(passport).toHaveBeenCalledOnce();

    passport.mockRestore();
  });
});

/**
 * La protection par défaut ne tient que si les deux guards restent enregistrés globalement.
 * C'est la panne qu'on ne verrait pas autrement : les routes répondraient 200 sans jeton.
 */
describe("Enregistrement global des guards", () => {
  it("déclare JwtAuthGuard puis RolesGuard comme APP_GUARD dans AppModule", () => {
    // `reflect-metadata` est chargé par NestJS, mais n'est pas une dépendance directe de l'API :
    // on lit la métadonnée du module sans en importer les types.
    const lire = (Reflect as unknown as { getMetadata: (cle: string, cible: object) => unknown })
      .getMetadata;
    const providers =
      (lire("providers", AppModule) as { provide?: unknown; useClass?: Type }[] | undefined) ?? [];
    const guards = providers.filter((p) => p.provide === APP_GUARD).map((p) => p.useClass);

    expect(guards).toEqual([JwtAuthGuard, RolesGuard]);
  });
});
