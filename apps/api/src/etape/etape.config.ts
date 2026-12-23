import { z } from "zod";
import { TournoiFormat } from "@prisma/client";
import type {
  FfaTiebreaker,
  QualificationSeeding,
  SeedingMethod,
  TiebreakCriterion,
} from "@epickem/engine";

/**
 * Configuration d'une étape, rangée dans `Etape.config` (JSON).
 *
 * Un schéma par format : chacun n'accepte que les réglages qui ont un sens pour lui, et refuse
 * le reste au lieu de l'ignorer. Un BO sur un FFA, ou un barème sur une élimination simple,
 * est une erreur de saisie, pas un réglage à garder en silence. Les valeurs par défaut sont
 * appliquées à l'écriture : ce qui est stocké est complet, et le lancement de l'étape (#29)
 * n'a rien à deviner.
 *
 * Les noms des clés sont en français, comme les champs de l'API ; les valeurs d'énumération
 * (`HEAD_TO_HEAD`, `BY_RANK`…) sont celles du moteur, que l'étape lui transmet telles quelles.
 */

/** Garde de complétude : échoue à la compilation si `Liste` oublie une valeur de `Type`. */
type EstComplet<Liste extends readonly string[], Type extends string> = [
  Exclude<Type, Liste[number]>,
] extends [never]
  ? true
  : never;

// Les listes ci-dessous sont les valeurs du moteur. `satisfies` refuse une valeur que le moteur
// ne connaît pas, et les gardes `EstComplet` refusent d'en oublier une : si le moteur ajoute un
// critère, l'API ne compile plus tant qu'elle ne l'accepte pas (ou ne le refuse pas exprès).
const CRITERES_DEPARTAGE = [
  "HEAD_TO_HEAD",
  "GAME_DIFFERENCE",
  "BUCHHOLZ",
  "SEED",
] as const satisfies readonly TiebreakCriterion[];
const _criteresDepartageComplets: EstComplet<typeof CRITERES_DEPARTAGE, TiebreakCriterion> = true;

const CRITERES_DEPARTAGE_FFA = [
  "WINS",
  "COUNTBACK",
  "LAST_GAME",
  "BONUS",
  "SEED",
] as const satisfies readonly FfaTiebreaker[];
const _criteresFfaComplets: EstComplet<typeof CRITERES_DEPARTAGE_FFA, FfaTiebreaker> = true;

const SEEDINGS_QUALIFICATION = [
  "BY_RANK",
  "CROSS",
] as const satisfies readonly QualificationSeeding[];
const _seedingsQualificationComplets: EstComplet<
  typeof SEEDINGS_QUALIFICATION,
  QualificationSeeding
> = true;

export const METHODES_SEEDING = [
  "MANUAL",
  "RANDOM",
  "RANKING",
] as const satisfies readonly SeedingMethod["type"][];
const _methodesSeedingCompletes: EstComplet<typeof METHODES_SEEDING, SeedingMethod["type"]> = true;

// ---------------------------------------------------------------------------------------
// Briques communes
// ---------------------------------------------------------------------------------------

/** Meilleur des 1, 3 ou 5 manches. */
const BestOfSchema = z.union([z.literal(1), z.literal(3), z.literal(5)]);

/**
 * Format de match : un BO par défaut, et des exceptions par tour (les finales se jouent
 * souvent en BO5 quand le reste se joue en BO3). Les tours se numérotent à partir de 1.
 */
const BestOfConfigSchema = z
  .strictObject({
    defaut: BestOfSchema.default(1),
    parTour: z
      .record(z.string().regex(/^[1-9]\d?$/, "Un tour est un entier de 1 à 99"), BestOfSchema)
      .optional(),
  })
  .default({ defaut: 1 });

/**
 * Seeding : manuel ou automatique. Seule la méthode se règle ici. L'ordre d'un seeding manuel,
 * ou les valeurs d'un classement, dépendent des participants, qui ne sont connus qu'au
 * lancement de l'étape : l'administrateur les fournit à ce moment-là (#29).
 */
const SeedingSchema = z
  .discriminatedUnion("type", [
    z.strictObject({ type: z.literal("MANUAL") }),
    z.strictObject({
      type: z.literal("RANDOM"),
      /** Graine du tirage : la même graine redonne le même seeding. Tirée au lancement si absente. */
      graine: z.union([z.string().min(1).max(100), z.number().int()]).optional(),
    }),
    z.strictObject({
      type: z.literal("RANKING"),
      /** `ASC` : la plus petite valeur est seed 1 (une place). `DESC` : la plus grande (un Elo). */
      direction: z.enum(["ASC", "DESC"]),
    }),
  ])
  .default({ type: "RANDOM" });

const PointsSchema = z.number().int().min(-1000).max(1000);

/** Points d'un match : victoire, nul, défaite. */
const BaremeSchema = z
  .strictObject({ victoire: PointsSchema, nul: PointsSchema, defaite: PointsSchema })
  .refine((bareme) => bareme.victoire > bareme.defaite, {
    message: "Une victoire doit rapporter plus de points qu'une défaite",
    path: ["victoire"],
  })
  .default({ victoire: 3, nul: 1, defaite: 0 });

const unique = (valeurs: readonly string[]) => new Set(valeurs).size === valeurs.length;

const departageSchema = <const T extends readonly [string, ...string[]]>(
  criteres: T,
  parDefaut: T[number][],
) =>
  z
    .array(z.enum(criteres))
    .max(criteres.length)
    .refine(unique, "Un critère de départage ne peut figurer qu'une fois")
    .default(parDefaut);

/**
 * Qualification vers l'étape suivante : les K premiers de chaque groupe. Pour un format sans
 * poules (élimination, ronde suisse, FFA), il n'y a qu'un seul groupe : `parGroupe` est alors
 * le nombre total de qualifiés.
 */
export const QualificationSchema = z.strictObject({
  parGroupe: z.number().int().min(1).max(256),
  /**
   * `BY_RANK` : tous les premiers d'abord, puis tous les deuxièmes. `CROSS` : placement croisé
   * pour une élimination (1er d'un groupe contre 2e d'un autre), avec 2 qualifiés par groupe.
   */
  seeding: z.enum(SEEDINGS_QUALIFICATION).default("BY_RANK"),
  /**
   * Ex aequo à la limite de qualification : `ERREUR` refuse, pour que l'organisateur tranche ;
   * `ORDRE` suit l'ordre du classement, déjà départagé par le seed.
   */
  egalite: z.enum(["ERREUR", "ORDRE"]).default("ERREUR"),
});

export type Qualification = z.infer<typeof QualificationSchema>;

// ---------------------------------------------------------------------------------------
// Un schéma par format
// ---------------------------------------------------------------------------------------

export const EliminationSimpleConfigSchema = z.strictObject({
  /** Match pour la 3e place, entre les perdants des demi-finales (4 participants au moins). */
  petiteFinale: z.boolean().default(false),
  bestOf: BestOfConfigSchema,
  seeding: SeedingSchema,
  qualification: QualificationSchema.optional(),
});

export const DoubleEliminationConfigSchema = z.strictObject({
  /** Si le vainqueur du loser bracket gagne la grande finale, les deux rejouent un match décisif. */
  reinitialisationGrandeFinale: z.boolean().default(true),
  bestOf: BestOfConfigSchema,
  seeding: SeedingSchema,
  qualification: QualificationSchema.optional(),
});

export const PoulesConfigSchema = z.strictObject({
  poules: z.number().int().min(1).max(64),
  /** 2 pour un aller-retour : chaque rencontre se rejoue, domicile et extérieur inversés. */
  matchsRetour: z.union([z.literal(1), z.literal(2)]).default(1),
  bareme: BaremeSchema,
  departage: departageSchema(CRITERES_DEPARTAGE, ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "SEED"]),
  bestOf: BestOfConfigSchema,
  seeding: SeedingSchema,
  qualification: QualificationSchema.optional(),
});

export const RondeSuisseConfigSchema = z.strictObject({
  /** Nombre de rondes. Par défaut ⌈log2 N⌉ au lancement, quand le nombre de participants est connu. */
  rondes: z.number().int().min(1).max(30).optional(),
  bareme: BaremeSchema,
  /** Points d'un exempt. Par défaut, ceux d'une victoire. */
  pointsExempt: PointsSchema.optional(),
  departage: departageSchema(CRITERES_DEPARTAGE, ["BUCHHOLZ", "GAME_DIFFERENCE", "SEED"]),
  bestOf: BestOfConfigSchema,
  seeding: SeedingSchema,
  qualification: QualificationSchema.optional(),
});

/**
 * Pas de BO en FFA : un lobby joue un nombre de manches, pas un match en manches gagnantes.
 */
export const FfaConfigSchema = z.strictObject({
  /** Nombre maximal de participants par lobby. */
  tailleLobby: z.number().int().min(2).max(64),
  /** Manches jouées par chaque lobby. */
  manches: z.number().int().min(1).max(20).default(1),
  /** Points selon la place : le premier élément pour la 1re place, le suivant pour la 2e… */
  pointsPlacement: z.array(z.number().int().min(0).max(10000)).min(1).max(64),
  departage: departageSchema(CRITERES_DEPARTAGE_FFA, ["WINS", "COUNTBACK", "LAST_GAME"]),
  seeding: SeedingSchema,
  qualification: QualificationSchema.optional(),
});

export type EliminationSimpleConfig = z.infer<typeof EliminationSimpleConfigSchema>;
export type DoubleEliminationConfig = z.infer<typeof DoubleEliminationConfigSchema>;
export type PoulesConfig = z.infer<typeof PoulesConfigSchema>;
export type RondeSuisseConfig = z.infer<typeof RondeSuisseConfigSchema>;
export type FfaConfig = z.infer<typeof FfaConfigSchema>;

/** La configuration d'une étape, étiquetée par son format. */
export type ConfigEtape =
  | { format: "SINGLE_ELIMINATION"; config: EliminationSimpleConfig }
  | { format: "DOUBLE_ELIMINATION"; config: DoubleEliminationConfig }
  | { format: "GROUP_STAGE"; config: PoulesConfig }
  | { format: "SWISS"; config: RondeSuisseConfig }
  | { format: "FFA"; config: FfaConfig };

export interface ErreurConfig {
  field: string;
  message: string;
  code: string;
}

export type ResultatConfig =
  { ok: true; valeur: ConfigEtape } | { ok: false; erreurs: ErreurConfig[] };

/**
 * Le schéma de configuration d'un format. Le `switch` est exhaustif : un format ajouté à
 * l'enum Prisma sans schéma ici ne compile pas.
 */
export function configSchemaFor(format: TournoiFormat): z.ZodType {
  switch (format) {
    case TournoiFormat.SINGLE_ELIMINATION:
      return EliminationSimpleConfigSchema;
    case TournoiFormat.DOUBLE_ELIMINATION:
      return DoubleEliminationConfigSchema;
    case TournoiFormat.GROUP_STAGE:
      return PoulesConfigSchema;
    case TournoiFormat.SWISS:
      return RondeSuisseConfigSchema;
    case TournoiFormat.FFA:
      return FfaConfigSchema;
  }
}

/** Valide une configuration pour un format, et la complète avec les valeurs par défaut. */
export function parseConfigEtape(format: TournoiFormat, brute: unknown): ResultatConfig {
  const resultat = configSchemaFor(format).safeParse(brute ?? {});
  if (!resultat.success) {
    return {
      ok: false,
      erreurs: resultat.error.issues.map((issue) => ({
        field: ["config", ...issue.path.map(String)].join("."),
        message: issue.message,
        code: issue.code,
      })),
    };
  }
  return { ok: true, valeur: { format, config: resultat.data } as ConfigEtape };
}
