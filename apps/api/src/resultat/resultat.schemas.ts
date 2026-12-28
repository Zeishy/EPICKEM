import { z } from "zod";

/** Numéro d'une manche dans l'URL : de 1 au plus grand BO possible, ou au plus grand nombre de manches d'un lobby. */
export const NumeroMancheSchema = z.coerce.number().int().min(1).max(99);

/**
 * La saisie d'une manche : le résultat de chaque participant, les statistiques du jeu, et, pour
 * une correction, la raison.
 *
 * Le résultat d'un participant est sa **place** dans la manche (1 pour le vainqueur d'un duel), ou
 * son **score** : sans places, elles se déduisent des scores, le plus haut score étant le mieux placé.
 * Pour un jeu où le plus petit score gagne (un temps), on donne les places.
 */
export const SaisirMancheInputSchema = z.strictObject({
  resultats: z
    .array(
      z.strictObject({
        /** Identifiant du participant du match (`MatchParticipant`), tel que le rend `GET /matchs/:id`. */
        participantId: z.string().min(1),
        placement: z.number().int().min(1).max(256).optional(),
        score: z.number().int().min(-1_000_000).max(1_000_000_000).optional(),
      }),
    )
    .min(2, "Une manche oppose au moins 2 participants")
    .max(256),
  statistiques: z
    .array(
      z.strictObject({
        /** Clé de la statistique, telle que le jeu la déclare. */
        cle: z.string().min(1).max(64),
        valeur: z.union([z.string().max(255), z.number().finite(), z.boolean()]),
        /** Le participant concerné. Absent : la statistique est celle de la manche (la carte). */
        participantId: z.string().min(1).optional(),
      }),
    )
    .max(200)
    .default([]),
  /** Obligatoire pour une correction : litige, erreur de saisie, synchronisation. */
  raison: z
    .string()
    .trim()
    .min(3, "La raison doit faire au moins 3 caractères")
    .max(500, "La raison ne peut pas dépasser 500 caractères")
    .optional(),
});

export type SaisirMancheInput = z.infer<typeof SaisirMancheInputSchema>;
