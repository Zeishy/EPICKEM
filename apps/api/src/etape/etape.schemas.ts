import { z } from "zod";
import { EtapeType, ModePronostic } from "@prisma/client";
import {
  DoubleEliminationConfigSchema,
  EliminationSimpleConfigSchema,
  FfaConfigSchema,
  PoulesConfigSchema,
  RondeSuisseConfigSchema,
} from "./etape.config.js";

const TypeEtapeSchema = z.enum(EtapeType);
const ModePronosticSchema = z.enum(ModePronostic);

const NomSchema = z
  .string()
  .trim()
  .min(1, "Le nom est requis")
  .max(255, "Le nom ne peut pas dépasser 255 caractères");

/** Un début, une fin : si les deux sont donnés, le début précède la fin. */
function validerDates(
  input: { commenceAt?: Date | null; termineAt?: Date | null },
  ctx: z.RefinementCtx,
): void {
  if (input.commenceAt && input.termineAt && input.commenceAt >= input.termineAt) {
    ctx.addIssue({
      code: "custom",
      path: ["commenceAt"],
      message: "La date de début doit être antérieure à la date de fin",
    });
  }
}

const champsCommuns = {
  nom: NomSchema,
  type: TypeEtapeSchema,
  /** Position dans le tournoi, de 1 à N + 1. Absent : l'étape se place en dernier. */
  ordre: z.number().int().min(1).optional(),
  /** Surcharge du mode de pronostic du tournoi. Absent ou `null` : l'étape hérite du tournoi. */
  modePronostic: ModePronosticSchema.optional().nullable(),
  commenceAt: z.coerce.date("Date de début invalide").optional().nullable(),
  termineAt: z.coerce.date("Date de fin invalide").optional().nullable(),
};

/**
 * Création d'une étape. Le format détermine le schéma de `config` : une configuration est
 * validée contre le seul format de l'étape, et complétée par ses valeurs par défaut.
 * Une élimination ou une ronde suisse n'ont aucun réglage obligatoire, `config` peut y
 * être omis ; les poules (nombre de poules) et le FFA (taille de lobby, points) en demandent.
 */
export const CreateEtapeInputSchema = z
  .discriminatedUnion("format", [
    z.strictObject({
      ...champsCommuns,
      format: z.literal("SINGLE_ELIMINATION"),
      config: EliminationSimpleConfigSchema.prefault({}),
    }),
    z.strictObject({
      ...champsCommuns,
      format: z.literal("DOUBLE_ELIMINATION"),
      config: DoubleEliminationConfigSchema.prefault({}),
    }),
    z.strictObject({
      ...champsCommuns,
      format: z.literal("GROUP_STAGE"),
      config: PoulesConfigSchema,
    }),
    z.strictObject({
      ...champsCommuns,
      format: z.literal("SWISS"),
      config: RondeSuisseConfigSchema.prefault({}),
    }),
    z.strictObject({
      ...champsCommuns,
      format: z.literal("FFA"),
      config: FfaConfigSchema,
    }),
  ])
  .superRefine(validerDates);

export type CreateEtapeInput = z.infer<typeof CreateEtapeInputSchema>;

/**
 * Modification d'une étape. Les champs absents ne changent pas.
 *
 * `config` remplace la configuration en entier : elle n'est pas fusionnée avec l'ancienne, ce
 * qui laisserait des réglages d'un format sur l'autre. Elle est validée contre le format de
 * l'étape (le nouveau, si `format` change), par le service qui connaît l'étape. Changer de
 * format exige donc de fournir la configuration qui va avec.
 */
export const UpdateEtapeInputSchema = z
  .strictObject({
    nom: NomSchema.optional(),
    type: TypeEtapeSchema.optional(),
    format: z
      .enum(["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION", "GROUP_STAGE", "SWISS", "FFA"])
      .optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    modePronostic: ModePronosticSchema.optional().nullable(),
    commenceAt: z.coerce.date("Date de début invalide").optional().nullable(),
    termineAt: z.coerce.date("Date de fin invalide").optional().nullable(),
  })
  .superRefine((input, ctx) => {
    if (input.format !== undefined && input.config === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["config"],
        message: "Changer de format demande la configuration qui va avec",
      });
    }
    validerDates(input, ctx);
  });

export type UpdateEtapeInput = z.infer<typeof UpdateEtapeInputSchema>;

/** Nouvel ordre des étapes : tous les identifiants du tournoi, chacun une fois, dans l'ordre voulu. */
export const ReorderEtapesInputSchema = z.strictObject({
  ordre: z
    .array(z.string().min(1))
    .min(1)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, "Une étape ne peut figurer qu'une fois"),
});

export type ReorderEtapesInput = z.infer<typeof ReorderEtapesInputSchema>;

export const VerificationQuerySchema = z.object({
  /** Nombre de participants attendus à l'entrée de la première étape. */
  participants: z.coerce.number().int().min(0).max(100000).optional(),
});

export type VerificationQuery = z.infer<typeof VerificationQuerySchema>;
