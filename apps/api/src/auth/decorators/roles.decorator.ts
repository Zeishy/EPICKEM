import { SetMetadata } from "@nestjs/common";
import type { Role } from "../auth.types.js";

/** Clé de métadonnée lue par `RolesGuard`. */
export const ROLES_KEY = "auth:roles";

/**
 * Restreint une route à certains rôles.
 *
 * Sans ce décorateur, une route authentifiée accepte tout utilisateur connecté : c'est le cas
 * des pronostics, que tout spectateur peut déposer. `@Roles("ADMIN")` réserve la route à
 * l'administration — création de jeux, de tournois, d'étapes, saisie des résultats.
 *
 * Posé sur une classe, il vaut pour toutes ses routes ; posé sur une méthode, il remplace
 * celui de la classe.
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
