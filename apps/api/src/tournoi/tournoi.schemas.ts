import { z } from "zod";
import {
  TournoiLieu,
  TournoiVisibilite,
  ModeParticipant,
  ModePronostic,
} from "@prisma/client";

// Enum schemas
const TournoiLieuSchema = z.enum([
  TournoiLieu.EN_LIGNE,
  TournoiLieu.PRESENTIEL,
  TournoiLieu.MIXTE,
]);

const TournoiVisibiliteSchema = z.enum([
  TournoiVisibilite.PUBLIQUE,
  TournoiVisibilite.INVITATION,
]);

const ModeParticipantSchema = z.enum([
  ModeParticipant.SOLO,
  ModeParticipant.EQUIPE,
]);

const ModePronosticSchema = z.enum([
  ModePronostic.MATCH,
  ModePronostic.ARBRE,
  ModePronostic.LES_DEUX,
]);

// Create tournament input
export const CreateTournoiInputSchema = z.object({
  jeuId: z.string().cuid(),
  nom: z.string().min(1).max(255),
  slug: z.string().min(1).max(255),
  lieu: TournoiLieuSchema,
  visibilite: TournoiVisibiliteSchema,
  description: z.string().max(5000).optional(),
  reglement: z.string().max(5000).optional(),
  modeParticipant: ModeParticipantSchema,
  modePronostic: ModePronosticSchema,
  tailleEquipeMin: z.number().int().positive().optional(),
  tailleEquipeMax: z.number().int().positive().optional(),
  commenceAt: z.coerce.date().optional(),
  termineAt: z.coerce.date().optional(),
});

export type CreateTournoiInput = z.infer<typeof CreateTournoiInputSchema>;

// Update tournament input - all fields are optional
export const UpdateTournoiInputSchema = z.object({
  nom: z.string().min(1).max(255).optional(),
  slug: z.string().min(1).max(255).optional(),
  lieu: TournoiLieuSchema.optional(),
  visibilite: TournoiVisibiliteSchema.optional(),
  description: z.string().max(5000).optional().nullable(),
  reglement: z.string().max(5000).optional().nullable(),
  modeParticipant: ModeParticipantSchema.optional(),
  modePronostic: ModePronosticSchema.optional(),
  tailleEquipeMin: z.number().int().positive().optional().nullable(),
  tailleEquipeMax: z.number().int().positive().optional().nullable(),
  commenceAt: z.coerce.date().optional().nullable(),
  termineAt: z.coerce.date().optional().nullable(),
});

export type UpdateTournoiInput = z.infer<typeof UpdateTournoiInputSchema>;

// Validation: if modeParticipant is EQUIPE, tailleEquipeMin and tailleEquipeMax are required
export const validateTournoiInput = (input: CreateTournoiInput | UpdateTournoiInput) => {
  if (
    input.modeParticipant === ModeParticipant.EQUIPE &&
    (!("tailleEquipeMin" in input && input.tailleEquipeMin) ||
      !("tailleEquipeMax" in input && input.tailleEquipeMax))
  ) {
    throw new Error("tailleEquipeMin and tailleEquipeMax are required for EQUIPE mode");
  }

  // Validate that tailleEquipeMin <= tailleEquipeMax if both are present
  if (
    "tailleEquipeMin" in input &&
    input.tailleEquipeMin &&
    "tailleEquipeMax" in input &&
    input.tailleEquipeMax &&
    input.tailleEquipeMin > input.tailleEquipeMax
  ) {
    throw new Error("tailleEquipeMin must be less than or equal to tailleEquipeMax");
  }

  // Validate that commenceAt is before termineAt if both are present
  if (
    "commenceAt" in input &&
    input.commenceAt &&
    "termineAt" in input &&
    input.termineAt &&
    input.commenceAt >= input.termineAt
  ) {
    throw new Error("commenceAt must be before termineAt");
  }
};
