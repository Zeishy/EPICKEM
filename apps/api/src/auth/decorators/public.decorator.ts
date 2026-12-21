import { SetMetadata } from "@nestjs/common";

/** Clé de métadonnée lue par `JwtAuthGuard`. */
export const PUBLIC_KEY = "auth:public";

/**
 * Ouvre une route sans authentification.
 *
 * Toutes les routes sont protégées par défaut (`JwtAuthGuard` est enregistré globalement) :
 * une nouvelle route l'est donc sans rien écrire. Ce décorateur est l'exception, à réserver
 * aux routes qui doivent répondre sans jeton : inscription, connexion, sonde de santé.
 */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
