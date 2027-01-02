import type { Resultat } from "./manche.js";

/**
 * Les statistiques relevées à chaque manche, validées contre celles que le jeu déclare (#19).
 *
 * Fonction pure : elle reçoit les définitions du jeu et ce que l'admin a saisi, et rend ce qu'il
 * faut écrire dans `StatistiqueValeur`.
 */

export interface DefinitionStatistique {
  id: string;
  cle: string;
  libelle: string;
  type: "LISTE" | "ENTIER" | "BOOLEEN" | "JOUEUR";
  /** Les choix d'une statistique de type LISTE. */
  options: unknown;
}

export interface EntreeStatistique {
  cle: string;
  valeur: string | number | boolean;
  /** Le participant concerné (kills, personnage joué). Absent : la statistique est celle de la manche (la carte). */
  participantId?: string | undefined;
}

export interface StatistiqueValidee {
  definitionId: string;
  participantId: string | null;
  valeur: string | number | boolean;
}

export interface ContexteStatistiques {
  /** Les participants du match, par identifiant de `MatchParticipant`. */
  participants: readonly string[];
  /** Les joueurs qui jouent ce match : une statistique de type JOUEUR (le MVP) en désigne un. */
  joueurs: ReadonlySet<string>;
}

/**
 * - une clé que le jeu ne déclare pas est refusée : elle ne servirait à aucun Pick'em ;
 * - la valeur doit être du type de la statistique : un nombre entier positif ou nul pour ENTIER,
 *   un booléen, un choix de la liste pour LISTE, un joueur du match pour JOUEUR ;
 * - une même statistique ne se donne qu'une fois par participant (ou une fois pour la manche).
 */
export function validerStatistiques(
  definitions: readonly DefinitionStatistique[],
  entrees: readonly EntreeStatistique[],
  contexte: ContexteStatistiques,
): Resultat<StatistiqueValidee[]> {
  const parCle = new Map(definitions.map((definition) => [definition.cle, definition]));
  const vues = new Set<string>();
  const validees: StatistiqueValidee[] = [];

  for (const [index, entree] of entrees.entries()) {
    const champ = `statistiques.${index}`;
    const definition = parCle.get(entree.cle);
    if (!definition) {
      return erreur(
        "STATISTIQUE_INCONNUE",
        `Ce jeu ne relève pas de statistique « ${entree.cle} »`,
        champ,
      );
    }

    if (
      entree.participantId !== undefined &&
      !contexte.participants.includes(entree.participantId)
    ) {
      return erreur(
        "PARTICIPANT_INCONNU",
        `« ${entree.participantId} » ne joue pas ce match`,
        `${champ}.participantId`,
      );
    }
    const cleUnique = `${entree.cle}|${entree.participantId ?? ""}`;
    if (vues.has(cleUnique)) {
      return erreur(
        "STATISTIQUE_EN_DOUBLE",
        `« ${definition.libelle} » est donnée plusieurs fois${entree.participantId ? " pour ce participant" : ""}`,
        champ,
      );
    }
    vues.add(cleUnique);

    const invalide = verifierValeur(definition, entree.valeur, contexte);
    if (invalide !== null) {
      return erreur("VALEUR_INVALIDE", invalide, `${champ}.valeur`);
    }

    validees.push({
      definitionId: definition.id,
      participantId: entree.participantId ?? null,
      valeur: entree.valeur,
    });
  }

  return { ok: true, valeur: validees };
}

function erreur(
  code: string,
  message: string,
  field: string,
): { ok: false; erreur: { code: string; message: string; field: string } } {
  return { ok: false, erreur: { code, message, field } };
}

/** Le message d'erreur d'une valeur qui ne convient pas à sa statistique, ou `null` si elle convient. */
function verifierValeur(
  definition: DefinitionStatistique,
  valeur: string | number | boolean,
  contexte: ContexteStatistiques,
): string | null {
  switch (definition.type) {
    case "ENTIER":
      return typeof valeur === "number" && Number.isInteger(valeur) && valeur >= 0
        ? null
        : `« ${definition.libelle} » attend un nombre entier, positif ou nul`;
    case "BOOLEEN":
      return typeof valeur === "boolean" ? null : `« ${definition.libelle} » attend vrai ou faux`;
    case "LISTE": {
      const choix = Array.isArray(definition.options) ? (definition.options as unknown[]) : [];
      return typeof valeur === "string" && choix.includes(valeur)
        ? null
        : `« ${definition.libelle} » doit être l'un de : ${choix.map(String).join(", ")}`;
    }
    case "JOUEUR":
      return typeof valeur === "string" && contexte.joueurs.has(valeur)
        ? null
        : `« ${definition.libelle} » doit désigner un joueur de ce match`;
  }
}
