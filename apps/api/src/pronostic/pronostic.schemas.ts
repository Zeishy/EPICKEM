import { z } from "zod";

export const PronosticScoreInputSchema = z.object({
  manche1: z.number().int().nonnegative(),
  manche2: z.number().int().nonnegative().optional(),
  manche3: z.number().int().nonnegative().optional(),
  manche4: z.number().int().nonnegative().optional(),
  manche5: z.number().int().nonnegative().optional(),
});

export const CreatePronosticInputSchema = z.object({
  utilisateurId: z.string().cuid("ID utilisateur invalide"),
  matchId: z.string().cuid("ID match invalide"),
  gagnantPredictionId: z.string().cuid().optional().nullable(),
  scorePredictionId: z.optional(
    z.object({
      manche1: z.number().int().nonnegative(),
      manche2: z.number().int().nonnegative().optional(),
      manche3: z.number().int().nonnegative().optional(),
      manche4: z.number().int().nonnegative().optional(),
      manche5: z.number().int().nonnegative().optional(),
    }),
  ),
});

export const UpdatePronosticInputSchema = z.object({
  gagnantPredictionId: z.string().cuid().optional().nullable(),
  scorePredictionId: z.optional(
    z.object({
      manche1: z.number().int().nonnegative(),
      manche2: z.number().int().nonnegative().optional(),
      manche3: z.number().int().nonnegative().optional(),
      manche4: z.number().int().nonnegative().optional(),
      manche5: z.number().int().nonnegative().optional(),
    }),
  ),
});

export const PronosticListQuerySchema = z.object({
  skip: z.coerce.number().int().nonnegative().default(0),
  take: z.coerce.number().int().positive().max(100).default(20),
});

export type CreatePronosticInput = z.infer<typeof CreatePronosticInputSchema>;
export type UpdatePronosticInput = z.infer<typeof UpdatePronosticInputSchema>;
export type PronosticListQuery = z.infer<typeof PronosticListQuerySchema>;
