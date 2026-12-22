/**
 * Rôles de `Utilisateur.role`, repris de l'enum Prisma `Role`.
 *
 * Ce type est écrit ici plutôt qu'importé de `@prisma/client` pour que `src/` compile sans
 * client Prisma généré : `pnpm bootstrap` ne le génère pas, donc un clone neuf échouerait
 * à la compilation. L'alignement avec l'enum Prisma est vérifié dans `roles.guard.test.ts`,
 * où le client est bien généré.
 */
export type Role = "ADMIN" | "UTILISATEUR";

export interface JwtPayload {
  sub: string;
  email: string;
  pseudo: string;
  role: Role;
  iat?: number;
  exp?: number;
}

export interface AuthUser {
  id: string;
  email: string;
  pseudo: string;
  role: Role;
}
