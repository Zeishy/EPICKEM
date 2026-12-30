import { z } from "zod";

/** Le plus long match possible est un BO5 : personne n'y gagne plus de 3 manches. */
const MANCHES_GAGNEES_MAX = 3;

/** ID du `MatchParticipant` donné gagnant ; `null` : match nul prédit. */
const GagnantPredictionSchema = z.string().cuid("ID participant invalide").nullable();

/**
 * Score exact : les manches gagnées par chacun des deux participants, par ID de
 * `MatchParticipant`. C'est la forme que compare le barème du moteur (`MatchPrediction.games`).
 * La cohérence avec le BO et le vainqueur dépend du match : voir `verifierPrediction`.
 */
const ScorePredictionSchema = z
  .record(
    z.string().cuid("ID participant invalide"),
    z.number().int().nonnegative().max(MANCHES_GAGNEES_MAX),
  )
  .refine((score) => Object.keys(score).length === 2, {
    message: "Donnez les manches gagnées par chacun des deux participants",
  });

/**
 * Pas d'`utilisateurId` : l'auteur est celui du jeton. L'objet est strict pour qu'un corps qui en
 * contient un soit refusé, plutôt qu'ignoré en silence.
 */
export const CreatePronosticInputSchema = z.strictObject({
  matchId: z.string().cuid("ID match invalide"),
  gagnantPredictionId: GagnantPredictionSchema,
  score: ScorePredictionSchema.optional(),
});

/** Un champ absent garde sa valeur ; `score: null` retire le score prédit. */
export const UpdatePronosticInputSchema = z
  .strictObject({
    gagnantPredictionId: GagnantPredictionSchema.optional(),
    score: ScorePredictionSchema.nullable().optional(),
  })
  .refine((input) => input.gagnantPredictionId !== undefined || input.score !== undefined, {
    message: "Donnez au moins un champ à modifier",
  });

export const PronosticListQuerySchema = z.object({
  skip: z.coerce.number().int().nonnegative().default(0),
  take: z.coerce.number().int().positive().max(100).default(20),
});

export type CreatePronosticInput = z.infer<typeof CreatePronosticInputSchema>;
export type UpdatePronosticInput = z.infer<typeof UpdatePronosticInputSchema>;
export type PronosticListQuery = z.infer<typeof PronosticListQuerySchema>;
