import { UnauthorizedException } from "@nestjs/common";
import type { ExecutionContext, Type } from "@nestjs/common";
import { APP_GUARD, Reflector } from "@nestjs/core";
import { JwtAuthGuard } from "../guards/jwt-auth.guard.js";
import { RolesGuard } from "../guards/roles.guard.js";
import { Public } from "../decorators/index.js";
import { AppModule } from "../../app.module.js";
import type { AuthUser } from "../auth.types.js";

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
    getType: () => "http",
  } as unknown as ExecutionContext;
}

const utilisateur: AuthUser = {
  id: "u1",
  email: "u1@example.test",
  pseudo: "u1",
  role: "UTILISATEUR",
};

const ouverte = () => contexte(RoutesTest, RoutesTest.prototype.ouverte);
const protegee = () => contexte(RoutesTest, RoutesTest.prototype.protegee);
const classeOuverte = () => contexte(ControleurOuvert, ControleurOuvert.prototype.heritee);

describe("JwtAuthGuard", () => {
  const guard = new JwtAuthGuard(new Reflector());

  describe("route protégée", () => {
    it("renvoie l'utilisateur quand Passport en a tiré un", () => {
      expect(guard.handleRequest(null, utilisateur, null, protegee())).toEqual(utilisateur);
    });

    it("refuse quand Passport n'a pas d'utilisateur", () => {
      expect(() => guard.handleRequest(null, false, null, protegee())).toThrow(
        UnauthorizedException,
      );
    });

    it("propage l'erreur de Passport telle quelle", () => {
      const panne = new Error("jeton illisible");

      expect(() => guard.handleRequest(panne, false, null, protegee())).toThrow(panne);
    });
  });

  describe("route publique", () => {
    it("laisse passer sans utilisateur", () => {
      expect(guard.handleRequest(null, false, null, ouverte())).toBeUndefined();
    });

    it("laisse passer sans utilisateur sur une classe entière marquée @Public()", () => {
      expect(guard.handleRequest(null, false, null, classeOuverte())).toBeUndefined();
    });

    it("traite un jeton invalide comme une absence de jeton", () => {
      const panne = new Error("jwt expired");

      expect(guard.handleRequest(panne, false, null, ouverte())).toBeUndefined();
    });

    /**
     * Le point qui compte : une route ouverte à tous doit quand même savoir qui l'appelle,
     * sinon toute règle de visibilité écrite en aval reste lettre morte.
     */
    it("renseigne tout de même l'utilisateur quand un jeton valide est présenté", () => {
      expect(guard.handleRequest(null, utilisateur, null, ouverte())).toEqual(utilisateur);
    });
  });

  it("juge un message WebSocket sur l'identité posée à la connexion, sans Passport", () => {
    const message = (methode: (...args: never[]) => unknown, data: object) =>
      ({
        ...contexte(RoutesTest, methode),
        getType: () => "ws",
        switchToWs: () => ({ getClient: () => ({ data }) }),
      }) as unknown as ExecutionContext;
    const { ouverte: publique, protegee: privee } = RoutesTest.prototype;

    expect(guard.canActivate(message(publique, {}))).toBe(true);
    expect(guard.canActivate(message(privee, {}))).toBe(false);
    expect(guard.canActivate(message(privee, { utilisateur }))).toBe(true);
  });

  it("interroge Passport sur toute route, publique comprise", () => {
    const parent = Object.getPrototypeOf(JwtAuthGuard.prototype) as {
      canActivate: (ctx: ExecutionContext) => boolean;
    };
    const passport = vi.spyOn(parent, "canActivate").mockReturnValue(true);

    expect(guard.canActivate(ouverte())).toBe(true);
    expect(guard.canActivate(protegee())).toBe(true);
    expect(passport).toHaveBeenCalledTimes(2);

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
