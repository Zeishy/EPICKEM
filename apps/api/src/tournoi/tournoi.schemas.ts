/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { z } from "zod";
import { TournoiLieu, TournoiVisibilite, ModeParticipant, ModePronostic } from "@prisma/client";

// Enum schemas
const TournoiLieuSchema = z.enum([TournoiLieu.EN_LIGNE, TournoiLieu.PRESENTIEL, TournoiLieu.MIXTE]);

const TournoiVisibiliteSchema = z.enum([TournoiVisibilite.PUBLIQUE, TournoiVisibilite.INVITATION]);

const ModeParticipantSchema = z.enum([ModeParticipant.SOLO, ModeParticipant.EQUIPE]);

const ModePronosticSchema = z.enum([
  ModePronostic.MATCH,
  ModePronostic.ARBRE,
  ModePronostic.LES_DEUX,
]);

// Query params schema for listing
export const TournoiListQuerySchema = z.object({
  skip: z.coerce.number().int().nonnegative().optional(),
  take: z.coerce.number().int().positive().max(100).optional(),
  jeuId: z.string().cuid().optional(),
  visibilite: TournoiVisibiliteSchema.optional(),
  statut: z.enum(["DRAFT", "UPCOMING", "LIVE", "COMPLETED", "ARCHIVED"]).optional(),
});

export type TournoiListQuery = z.infer<typeof TournoiListQuerySchema>;

/**
 * Validation des invariants inter-champs pour les tournois.
 * Utilisée dans les superRefine de CreateTournoiInputSchema et UpdateTournoiInputSchema.
 * @param input Données du tournoi (partiellement remplies dans le cas d'une mise à jour)
 * @param ctx Contexte de validation Zod (type any utilisé par Zod SuperRefine)
 */
function validateTournoiCrossFields(
  input: {
    modeParticipant?: unknown;
    tailleEquipeMin?: unknown;
    tailleEquipeMax?: unknown;
    commenceAt?: unknown;
    termineAt?: unknown;
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: any,
): void {
  // Check EQUIPE mode team sizes
  if (input.modeParticipant === ModeParticipant.EQUIPE) {
    if (!input.tailleEquipeMin) {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tailleEquipeMin"],
        message: "La taille minimum d'équipe est requise pour le mode EQUIPE",
      });
    }
    if (!input.tailleEquipeMax) {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-call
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
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call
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
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call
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
    tailleEquipeMin: z.number().int("Doit être un entier").positive("Doit être positif").optional(),
    tailleEquipeMax: z.number().int("Doit être un entier").positive("Doit être positif").optional(),
    commenceAt: z.coerce.date("Date de début invalide").optional(),
    termineAt: z.coerce.date("Date de fin invalide").optional(),
  })
  .superRefine(validateTournoiCrossFields);

export type CreateTournoiInput = z.infer<typeof CreateTournoiInputSchema>;

// Update tournament input - all fields are optional
export const UpdateTournoiInputSchema = z
  .object({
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
  })
  .superRefine(validateTournoiCrossFields);

export type UpdateTournoiInput = z.infer<typeof UpdateTournoiInputSchema>;
