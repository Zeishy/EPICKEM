import { Injectable, UnauthorizedException } from "@nestjs/common";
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
 *
 * Passport est interrogé **sur toutes les routes**, y compris les publiques : une route publique
 * reçoit ainsi `req.user` quand l'appelant a présenté un jeton valide, et `undefined` sinon.
 * C'est ce qui permet à une route ouverte à tous d'adapter sa réponse à celui qui la demande —
 * par exemple ne lister que les tournois publics à un visiteur, et tout à un administrateur.
 * Sans ça, `@Public()` rendrait `req.user` définitivement vide et toute règle de visibilité
 * écrite en aval serait inopérante.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard("jwt") {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  /**
   * Décide du sort d'une requête dont Passport n'a pas pu tirer d'utilisateur.
   *
   * Sur une route publique, l'absence d'utilisateur est normale : on laisse passer avec
   * `req.user` à `undefined`. Un jeton expiré ou malformé y est traité comme une absence de
   * jeton, pour qu'une route ouverte à tous le reste. Ailleurs, on refuse.
   */
  override handleRequest<TUser = unknown>(
    err: unknown,
    user: unknown,
    _info: unknown,
    context: ExecutionContext,
  ): TUser {
    if (err !== null && err !== undefined) {
      if (this.estPublique(context)) return undefined as TUser;
      throw err instanceof Error ? err : new UnauthorizedException();
    }

    if (user === false || user === null || user === undefined) {
      if (this.estPublique(context)) return undefined as TUser;
      throw new UnauthorizedException();
    }

    return user as TUser;
  }

  private estPublique(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true
    );
  }
}
