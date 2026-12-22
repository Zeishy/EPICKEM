import { SetMetadata } from "@nestjs/common";

/** Clé de métadonnée lue par `JwtAuthGuard`. */
export const PUBLIC_KEY = "auth:public";

/**
 * Rend une route accessible sans jeton.
 *
 * Toutes les routes sont protégées par défaut (`JwtAuthGuard` est enregistré globalement) :
 * une nouvelle route l'est donc sans rien écrire. Ce décorateur est l'exception, à réserver
 * aux routes qui doivent répondre sans jeton : inscription, connexion, sonde de santé, et
 * tout ce qu'un visiteur non connecté doit pouvoir consulter.
 *
 * « Public » ne veut pas dire « anonyme » : si l'appelant présente un jeton valide, `req.user`
 * est tout de même renseigné. Une route publique peut donc adapter sa réponse à celui qui la
 * demande, sans fermer la porte à ceux qui ne sont pas connectés.
 */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
