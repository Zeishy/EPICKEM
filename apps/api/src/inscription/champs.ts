import { z } from "zod";

/**
 * Champs personnalisés d'un tournoi : ce que l'admin demande en plus à l'inscription (pseudo en
 * jeu, rang, plateforme…). `Tournoi.champsInscription` en porte la définition, et
 * `Inscription.champsPersonnalises` les réponses, rangées par clé.
 */

export const TYPES_CHAMP = ["TEXTE", "NOMBRE", "LISTE"] as const;

const unique = (valeurs: readonly string[]) => new Set(valeurs).size === valeurs.length;

export const ChampInscriptionSchema = z
  .strictObject({
    /** Clé stable sous laquelle la réponse est rangée. Elle ne change pas quand le libellé change. */
    cle: z
      .string()
      .min(1, "La clé est requise")
      .max(64, "La clé ne peut pas dépasser 64 caractères")
      .regex(
        /^[a-z][a-z0-9_]*$/,
        "La clé doit commencer par une lettre minuscule et ne contenir que des minuscules, chiffres et underscores",
      ),
    libelle: z
      .string()
      .trim()
      .min(1, "Le libellé est requis")
      .max(255, "Le libellé ne peut pas dépasser 255 caractères"),
    type: z.enum(TYPES_CHAMP),
    obligatoire: z.boolean().default(false),
    /** Les choix d'un champ `LISTE` (plateforme : PC, PlayStation, Xbox…). */
    options: z
      .array(
        z
          .string()
          .trim()
          .min(1, "Un choix ne peut pas être vide")
          .max(100, "Un choix ne peut pas dépasser 100 caractères"),
      )
      .min(2, "Une liste doit proposer au moins 2 choix")
      .max(100, "Une liste ne peut pas proposer plus de 100 choix")
      .refine(unique, "Les choix d'une liste doivent être distincts")
      .optional(),
  })
  .superRefine((champ, ctx) => {
    if (champ.type === "LISTE" && !champ.options) {
      ctx.addIssue({
        code: "custom",
        path: ["options"],
        message: "Un champ de type LISTE doit définir ses choix",
      });
    }
    if (champ.type !== "LISTE" && champ.options) {
      ctx.addIssue({
        code: "custom",
        path: ["options"],
        message: "Seul un champ de type LISTE a des choix",
      });
    }
  });

export const ChampsInscriptionSchema = z
  .array(ChampInscriptionSchema)
  .max(20, "Un tournoi ne peut pas demander plus de 20 champs")
  .refine(
    (champs) => unique(champs.map((champ) => champ.cle)),
    "Deux champs ne peuvent pas avoir la même clé",
  );

export type ChampInscription = z.infer<typeof ChampInscriptionSchema>;

/** Les réponses d'un joueur, rangées par clé de champ. */
export type Reponses = Record<string, string | number>;

export interface ErreurReponse {
  field: string;
  message: string;
  code: string;
}

export type ResultatReponses =
  { ok: true; valeur: Reponses } | { ok: false; erreurs: ErreurReponse[] };

const LONGUEUR_MAX_TEXTE = 500;

/**
 * Vérifie des réponses contre les champs que le tournoi demande.
 *
 * - une clé qui n'est pas un champ du tournoi est refusée, plutôt qu'enregistrée en silence ;
 * - un champ obligatoire absent est refusé, sauf quand `exigerObligatoires` est faux : un admin
 *   qui inscrit quelqu'un à la main ne connaît pas toujours son rang ou son pseudo en jeu ;
 * - un texte vide compte comme absent ;
 * - une réponse doit être du type du champ, et dans ses choix pour une liste.
 */
export function validerReponses(
  champs: readonly ChampInscription[],
  brutes: Readonly<Record<string, unknown>> | undefined,
  options: { exigerObligatoires: boolean },
): ResultatReponses {
  const reponses = brutes ?? {};
  const erreurs: ErreurReponse[] = [];
  const valeur: Reponses = {};

  const signaler = (cle: string, code: string, message: string) =>
    erreurs.push({ field: `champs.${cle}`, message, code });

  const connues = new Set(champs.map((champ) => champ.cle));
  for (const cle of Object.keys(reponses)) {
    if (!connues.has(cle)) {
      signaler(cle, "unrecognized_keys", `Ce tournoi ne demande pas de champ « ${cle} »`);
    }
  }

  for (const champ of champs) {
    const brute = reponses[champ.cle];
    const absent =
      brute === undefined || brute === null || (typeof brute === "string" && brute.trim() === "");

    if (absent) {
      if (champ.obligatoire && options.exigerObligatoires) {
        signaler(champ.cle, "required", `« ${champ.libelle} » est obligatoire`);
      }
      continue;
    }

    switch (champ.type) {
      case "TEXTE":
        if (typeof brute !== "string") {
          signaler(champ.cle, "invalid_type", `« ${champ.libelle} » attend un texte`);
        } else if (brute.trim().length > LONGUEUR_MAX_TEXTE) {
          signaler(
            champ.cle,
            "too_big",
            `« ${champ.libelle} » ne peut pas dépasser ${LONGUEUR_MAX_TEXTE} caractères`,
          );
        } else {
          valeur[champ.cle] = brute.trim();
        }
        break;
      case "NOMBRE":
        if (typeof brute !== "number" || !Number.isFinite(brute)) {
          signaler(champ.cle, "invalid_type", `« ${champ.libelle} » attend un nombre`);
        } else {
          valeur[champ.cle] = brute;
        }
        break;
      case "LISTE":
        if (typeof brute !== "string" || !champ.options?.includes(brute)) {
          signaler(
            champ.cle,
            "invalid_value",
            `« ${champ.libelle} » doit être l'un de : ${(champ.options ?? []).join(", ")}`,
          );
        } else {
          valeur[champ.cle] = brute;
        }
        break;
    }
  }

  return erreurs.length > 0 ? { ok: false, erreurs } : { ok: true, valeur };
}
