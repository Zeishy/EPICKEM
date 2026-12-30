import { z } from "zod";

/**
 * Ce que l'admin fournit en lançant une étape, selon la méthode de seeding de l'étape :
 *
 * - seeding manuel : `ordre`, les identifiants d'inscription du seed 1 au dernier ;
 * - seeding par classement : `valeurs`, une valeur par identifiant d'inscription (une place au
 *   classement, un Elo…), dans le sens que l'étape a configuré ;
 * - seeding aléatoire : rien.
 *
 * Fournir ce que la méthode n'utilise pas est refusé : voir `semer`.
 */
export const LancerEtapeInputSchema = z
  .strictObject({
    ordre: z
      .array(z.string().min(1))
      .min(2, "Un seeding manuel nomme au moins 2 participants")
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "Un participant ne peut figurer qu'une fois",
      )
      .optional(),
    valeurs: z.record(z.string().min(1), z.number().finite()).optional(),
  })
  .prefault({});

export type LancerEtapeInput = z.infer<typeof LancerEtapeInputSchema>;
