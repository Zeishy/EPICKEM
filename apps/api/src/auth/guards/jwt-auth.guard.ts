import { Injectable } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthGuard } from "@nestjs/passport";
import { PUBLIC_KEY } from "../decorators/index.js";

/**
 * Exige un jeton JWT valide, sauf sur les routes marquées `@Public()`.
 *
 * Enregistré globalement dans `AppModule` : toute route est protégée par défaut, y compris
 * celles ajoutées plus tard. C'est volontaire — une route oubliée répond 401, elle ne s'ouvre
 * pas silencieusement.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard("jwt") {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  override canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic === true) return true;

    return super.canActivate(context);
  }
}
