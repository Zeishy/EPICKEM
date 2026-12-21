import { ForbiddenException, Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Role } from "@prisma/client";
import { ROLES_KEY } from "../decorators/index.js";
import type { AuthUser } from "../auth.types.js";

/**
 * Vérifie le rôle exigé par `@Roles(...)`.
 *
 * Enregistré globalement dans `AppModule`, après `JwtAuthGuard` : quand il s'exécute,
 * l'utilisateur est déjà authentifié et posé sur la requête par la stratégie JWT.
 *
 * Sans `@Roles(...)`, la route accepte tout utilisateur connecté.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (required === undefined || required.length === 0) return true;

    const { user } = context.switchToHttp().getRequest<{ user?: AuthUser }>();

    // Une route à rôle sans utilisateur authentifié : `@Public()` et `@Roles()` ensemble,
    // ou un guard global retiré. On refuse plutôt que de laisser passer.
    if (!user) {
      throw new ForbiddenException("Authentification requise pour cette route");
    }

    if (!required.includes(user.role)) {
      throw new ForbiddenException("Rôle insuffisant pour cette action");
    }

    return true;
  }
}
