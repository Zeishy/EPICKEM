import { Injectable } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import { JwtAuthGuard } from "./jwt-auth.guard.js";

/**
 * Authentifie si un jeton est présent, sans jamais l'exiger.
 *
 * Posé sur une route, il renseigne `req.user` quand l'appelant a présenté un jeton valide et
 * laisse `undefined` sinon — jeton absent, expiré ou illisible sont traités de la même façon.
 * C'est ce qu'il faut à une route consultable sans compte dont la réponse dépend tout de même
 * de qui la demande : lister les tournois publics à un visiteur, et tous à un administrateur.
 *
 * **À poser avec `@Public()`.** Les guards globaux s'exécutent *avant* ceux de la route : sans
 * `@Public()`, le `JwtAuthGuard` global d'`AppModule` refuse la requête en 401 avant que
 * celui-ci n'ait son mot à dire.
 *
 * ```ts
 * @Public()
 * @UseGuards(OptionalJwtAuthGuard)
 * @Get()
 * async list(@Req() req: ExpressRequest) {
 *   const user = req.user as AuthUser | undefined;
 * }
 * ```
 *
 * À noter : `@Public()` suffit à lui seul, puisque le guard global renseigne déjà `req.user`
 * sur les routes publiques. Ce guard reste utile pour dire l'intention à la lecture, et pour
 * une route qui devrait rester facultative même si la protection globale changeait.
 */
@Injectable()
export class OptionalJwtAuthGuard extends JwtAuthGuard {
  /**
   * Ne refuse jamais : l'absence d'utilisateur est le cas nominal, pas une erreur.
   */
  override handleRequest<TUser = unknown>(
    err: unknown,
    user: unknown,
    _info: unknown,
    _context: ExecutionContext,
  ): TUser {
    if (err !== null && err !== undefined) return undefined as TUser;
    if (user === false || user === null || user === undefined) return undefined as TUser;

    return user as TUser;
  }
}
