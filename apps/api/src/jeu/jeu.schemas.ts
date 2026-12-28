import { z } from "zod";
import { StatistiqueType } from "@prisma/client";

// Enum dérivé de l'enum Prisma, comme pour les tournois : un type ajouté dans le schéma de
// données est accepté ici sans retouche, un type retiré casse la compilation.
const StatistiqueTypeSchema = z.enum(StatistiqueType);

const SlugSchema = z
  .string()
  .min(1, "Le slug est requis")
  .max(255, "Le slug ne peut pas dépasser 255 caractères")
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    "Le slug doit contenir uniquement des lettres minuscules, chiffres et tirets",
  );

const NomSchema = z
  .string()
  .trim()
  .min(1, "Le nom est requis")
  .max(255, "Le nom ne peut pas dépasser 255 caractères");

const EditeurSchema = z
  .string()
  .trim()
  .min(1, "L'éditeur ne peut pas être vide")
  .max(255, "L'éditeur ne peut pas dépasser 255 caractères");

// ---------------------------------------------------------------------------------------
// Jeux
// ---------------------------------------------------------------------------------------

export const CreateJeuInputSchema = z.object({
  slug: SlugSchema,
  nom: NomSchema,
  editeur: EditeurSchema.optional().nullable(),
});

export type CreateJeuInput = z.infer<typeof CreateJeuInputSchema>;

export const UpdateJeuInputSchema = z.object({
  slug: SlugSchema.optional(),
  nom: NomSchema.optional(),
  editeur: EditeurSchema.optional().nullable(),
});

export type UpdateJeuInput = z.infer<typeof UpdateJeuInputSchema>;

export const JeuListQuerySchema = z.object({
  skip: z.coerce.number().int().nonnegative().optional(),
  take: z.coerce.number().int().positive().max(100).optional().default(20),
});

export type JeuListQuery = z.infer<typeof JeuListQuerySchema>;

// ---------------------------------------------------------------------------------------
// Statistiques relevées à chaque manche
// ---------------------------------------------------------------------------------------

/**
 * Clé technique d'une statistique : stable, propre au jeu, réutilisée par l'import et le
 * simulateur pour désigner la statistique sans dépendre de son libellé affiché.
 */
const CleSchema = z
  .string()
  .min(1, "La clé est requise")
  .max(64, "La clé ne peut pas dépasser 64 caractères")
  .regex(
    /^[a-z][a-z0-9_]*$/,
    "La clé doit commencer par une lettre minuscule et ne contenir que des minuscules, chiffres et underscores",
  );

const LibelleSchema = z
  .string()
  .trim()
  .min(1, "Le libellé est requis")
  .max(255, "Le libellé ne peut pas dépasser 255 caractères");

/**
 * Choix d'une statistique de type LISTE (personnage, carte…), stockés tels quels dans la
 * colonne JSON `options`. Une liste d'un seul choix n'a rien à choisir, d'où le minimum de 2.
 */
export const OptionsListeSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, "Un choix ne peut pas être vide")
      .max(100, "Un choix ne peut pas dépasser 100 caractères"),
  )
  .min(2, "Une liste doit proposer au moins 2 choix")
  .max(200, "Une liste ne peut pas proposer plus de 200 choix")
  .refine(
    (choix) => new Set(choix).size === choix.length,
    "Les choix d'une liste doivent être distincts",
  );

export const CreateStatistiqueInputSchema = z
  .object({
    cle: CleSchema,
    libelle: LibelleSchema,
    type: StatistiqueTypeSchema,
    options: OptionsListeSchema.optional().nullable(),
  })
  .superRefine((input, ctx) => {
    if (input.type === StatistiqueType.LISTE && !input.options) {
      ctx.addIssue({
        code: "custom",
        path: ["options"],
        message: "Une statistique de type LISTE doit définir ses choix",
      });
    }
    if (input.type !== StatistiqueType.LISTE && input.options != null) {
      ctx.addIssue({
        code: "custom",
        path: ["options"],
        message: "Seule une statistique de type LISTE a des choix",
      });
    }
  });

export type CreateStatistiqueInput = z.infer<typeof CreateStatistiqueInputSchema>;

/**
 * Le type et la clé d'une statistique ne se modifient pas : des valeurs déjà relevées dans
 * des manches y sont rattachées, et changer l'un ou l'autre les rendrait illisibles. Le schéma
 * est donc strict : un PATCH qui tente de les changer est refusé (400), plutôt qu'ignoré
 * en silence. Pour changer de type, on supprime la statistique et on en crée une autre.
 */
export const UpdateStatistiqueInputSchema = z.strictObject({
  libelle: LibelleSchema.optional(),
  options: OptionsListeSchema.optional(),
});

export type UpdateStatistiqueInput = z.infer<typeof UpdateStatistiqueInputSchema>;
