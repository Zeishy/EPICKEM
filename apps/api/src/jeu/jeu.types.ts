import type { Jeu, StatistiqueDefinition } from "@prisma/client";

/** Un jeu avec les statistiques relevées à chaque manche. */
export type JeuAvecStatistiques = Jeu & { statistiques: StatistiqueDefinition[] };
