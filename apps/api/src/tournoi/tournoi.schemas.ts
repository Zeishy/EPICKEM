import { z } from "zod";
import {
  TournoiLieu,
  TournoiVisibilite,
  TournoiStatut,
  ModeInscription,
  ModeParticipant,
  ModePronostic,
} from "@prisma/client";
import { ChampsInscriptionSchema } from "../inscription/champs.js";

// Enum schemas dérivés des enums Prisma : une valeur ajoutée côté schéma de données est
// acceptée par l'API sans retouche ici, et une valeur retirée casse la compilation.
const TournoiLieuSchema = z.enum(TournoiLieu);

const TournoiVisibiliteSchema = z.enum(TournoiVisibilite);

const ModeParticipantSchema = z.enum(ModeParticipant);

const ModePronosticSchema = z.enum(ModePronostic);

const ModeInscriptionSchema = z.enum(ModeInscription);

// Nombre de places : absent ou `null` pour illimité.
const PlacesSchema = z
  .number()
  .int("Doit être un entier")
  .min(1, "Un tournoi a au moins 1 place")
  .max(100000, "Un tournoi ne peut pas dépasser 100 000 places");

// Query params schema for listing
export const TournoiListQuerySchema = z.object({
  skip: z.coerce.number().int().nonnegative().optional(),
  take: z.coerce.number().int().positive().max(100).optional().default(20),
  jeuId: z.string().cuid().optional(),
  visibilite: TournoiVisibiliteSchema.optional(),
  statut: z.enum(TournoiStatut).optional(),
});

export type TournoiListQuery = z.infer<typeof TournoiListQuerySchema>;

/**
 * Validation des invariants inter-champs pour les tournois.
 *
 * **Uniquement sur la création**, où la requête porte l'état complet du tournoi.
 *
 * Elle n'est volontairement pas posée sur `UpdateTournoiInputSchema` : un PATCH ne porte
 * qu'un fragment, et ces trois règles portent sur l'état *final*. Les appliquer au patch
 * seul se trompe dans les deux sens — `{ modeParticipant: "EQUIPE" }` serait refusé sur un
 * tournoi qui a déjà ses deux tailles, et `{ tailleEquipeMin: null }` serait accepté sur un
 * tournoi en mode EQUIPE. Sur la mise à jour, c'est `TournoiService.validateTournoiInvariants`
 * qui tranche, après fusion du patch avec la ligne en base.
 *
 * @param input Données du tournoi
 * @param ctx Contexte de validation Zod
 */
function validateTournoiCrossFields(
  input: {
    modeParticipant?: unknown;
    tailleEquipeMin?: unknown;
    tailleEquipeMax?: unknown;
    commenceAt?: unknown;
    termineAt?: unknown;
  },
  ctx: z.RefinementCtx,
): void {
  // Check EQUIPE mode team sizes
  if (input.modeParticipant === ModeParticipant.EQUIPE) {
    if (!input.tailleEquipeMin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tailleEquipeMin"],
        message: "La taille minimum d'équipe est requise pour le mode EQUIPE",
      });
    }
    if (!input.tailleEquipeMax) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tailleEquipeMax"],
        message: "La taille maximum d'équipe est requise pour le mode EQUIPE",
      });
    }
  }

  // Check team size ordering
  if (
    input.tailleEquipeMin &&
    input.tailleEquipeMax &&
    (input.tailleEquipeMin as number) > (input.tailleEquipeMax as number)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["tailleEquipeMin"],
      message: "La taille minimum doit être inférieure ou égale à la taille maximum",
    });
  }

  // Check date ordering
  if (
    input.commenceAt &&
    input.termineAt &&
    (input.commenceAt as Date) >= (input.termineAt as Date)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["commenceAt"],
      message: "La date de début doit être antérieure à la date de fin",
    });
  }
}

// Create tournament input with validation
export const CreateTournoiInputSchema = z
  .object({
    jeuId: z.string().cuid("ID du jeu invalide"),
    nom: z
      .string()
      .min(1, "Le nom est requis")
      .max(255, "Le nom ne peut pas dépasser 255 caractères"),
    slug: z
      .string()
      .min(1, "Le slug est requis")
      .max(255, "Le slug ne peut pas dépasser 255 caractères")
      .regex(
        /^[a-z0-9]+(-[a-z0-9]+)*$/,
        "Le slug doit contenir uniquement des lettres minuscules, chiffres et tirets",
      ),
    lieu: TournoiLieuSchema,
    visibilite: TournoiVisibiliteSchema,
    description: z
      .string()
      .max(5000, "La description ne peut pas dépasser 5000 caractères")
      .optional(),
    reglement: z.string().max(5000, "Le règlement ne peut pas dépasser 5000 caractères").optional(),
    modeParticipant: ModeParticipantSchema,
    modePronostic: ModePronosticSchema,
    modeInscription: ModeInscriptionSchema.optional(),
    places: PlacesSchema.optional().nullable(),
    champsInscription: ChampsInscriptionSchema.optional().nullable(),
    tailleEquipeMin: z.number().int("Doit être un entier").positive("Doit être positif").optional(),
    tailleEquipeMax: z.number().int("Doit être un entier").positive("Doit être positif").optional(),
    commenceAt: z.coerce.date("Date de début invalide").optional(),
    termineAt: z.coerce.date("Date de fin invalide").optional(),
  })
  .superRefine(validateTournoiCrossFields);

export type CreateTournoiInput = z.infer<typeof CreateTournoiInputSchema>;

// Update tournament input - all fields are optional
export const UpdateTournoiInputSchema = z.object({
  nom: z
    .string()
    .min(1, "Le nom est requis")
    .max(255, "Le nom ne peut pas dépasser 255 caractères")
    .optional(),
  slug: z
    .string()
    .min(1, "Le slug est requis")
    .max(255, "Le slug ne peut pas dépasser 255 caractères")
    .regex(
      /^[a-z0-9]+(-[a-z0-9]+)*$/,
      "Le slug doit contenir uniquement des lettres minuscules, chiffres et tirets",
    )
    .optional(),
  lieu: TournoiLieuSchema.optional(),
  visibilite: TournoiVisibiliteSchema.optional(),
  description: z
    .string()
    .max(5000, "La description ne peut pas dépasser 5000 caractères")
    .optional()
    .nullable(),
  reglement: z
    .string()
    .max(5000, "Le règlement ne peut pas dépasser 5000 caractères")
    .optional()
    .nullable(),
  modeParticipant: ModeParticipantSchema.optional(),
  modePronostic: ModePronosticSchema.optional(),
  modeInscription: ModeInscriptionSchema.optional(),
  places: PlacesSchema.optional().nullable(),
  champsInscription: ChampsInscriptionSchema.optional().nullable(),
  tailleEquipeMin: z
    .number()
    .int("Doit être un entier")
    .positive("Doit être positif")
    .optional()
    .nullable(),
  tailleEquipeMax: z
    .number()
    .int("Doit être un entier")
    .positive("Doit être positif")
    .optional()
    .nullable(),
  commenceAt: z.coerce.date("Date de début invalide").optional().nullable(),
  termineAt: z.coerce.date("Date de fin invalide").optional().nullable(),
});
// Pas de `.superRefine(validateTournoiCrossFields)` ici, volontairement : voir la JSDoc de
// cette fonction. Les invariants inter-champs d'une mise à jour sont vérifiés sur l'état
// fusionné, dans TournoiService.validateTournoiInvariants.

export type UpdateTournoiInput = z.infer<typeof UpdateTournoiInputSchema>;
