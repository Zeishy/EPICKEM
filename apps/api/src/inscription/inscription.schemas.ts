import { z } from "zod";
import { InscriptionStatut } from "@prisma/client";

/** Réponses aux champs personnalisés du tournoi, rangées par clé. Validées contre ses champs par le service. */
const ReponsesSchema = z.record(z.string(), z.unknown()).optional();

/** Inscription de l'utilisateur connecté à un tournoi. */
export const CreateInscriptionInputSchema = z.strictObject({
  champs: ReponsesSchema,
});

export type CreateInscriptionInput = z.infer<typeof CreateInscriptionInputSchema>;

/**
 * Inscription d'un participant par l'admin. Le participant se désigne par son compte
 * (`utilisateurId`), ou par un simple `pseudo` : le joueur est alors créé sans compte, ce qui
 * couvre les tournois en présentiel dont les participants n'ont pas de compte. Un seul des deux.
 */
export const CreateInscriptionAdminInputSchema = z
  .strictObject({
    utilisateurId: z.string().min(1).optional(),
    pseudo: z
      .string()
      .trim()
      .min(1, "Le pseudo est requis")
      .max(100, "Le pseudo ne peut pas dépasser 100 caractères")
      .optional(),
    champs: ReponsesSchema,
  })
  .superRefine((input, ctx) => {
    if ((input.utilisateurId === undefined) === (input.pseudo === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["utilisateurId"],
        message:
          "Indiquez soit utilisateurId (un compte existant), soit pseudo (un joueur sans compte)",
      });
    }
  });

export type CreateInscriptionAdminInput = z.infer<typeof CreateInscriptionAdminInputSchema>;

/**
 * Décision de l'admin sur une inscription : l'accepter (`CONFIRMED`, ou la liste d'attente si
 * le tournoi est complet) ou la refuser (`REJECTED`, ce qui retire aussi un participant déjà confirmé).
 */
export const DecisionInscriptionInputSchema = z.strictObject({
  statut: z.enum([InscriptionStatut.CONFIRMED, InscriptionStatut.REJECTED]),
});

export type DecisionInscriptionInput = z.infer<typeof DecisionInscriptionInputSchema>;

export const InscriptionListQuerySchema = z.object({
  /** Réservé à l'admin : un visiteur ne voit que les participants confirmés. */
  statut: z.enum(InscriptionStatut).optional(),
  skip: z.coerce.number().int().nonnegative().optional(),
  take: z.coerce.number().int().positive().max(200).optional().default(50),
});

export type InscriptionListQuery = z.infer<typeof InscriptionListQuerySchema>;
