import type { BracketLink, BracketSlot, FfaStage, GroupStage, SwissRound } from "@epickem/engine";

/**
 * Plan d'une étape : ce que le moteur a généré, traduit en lignes `Match` et `MatchParticipant`.
 *
 * Ce fichier est pur : il ne touche ni la base ni Nest. Il reçoit la sortie du moteur et rend
 * des matchs prêts à être écrits, avec des liens entre eux exprimés par les identifiants du
 * moteur (`cle`). L'écriture les remplace par les identifiants de la base.
 */

export type CoteArbre = "WINNER" | "LOSER" | "GRAND_FINAL";

/** Où part un participant à la fin d'un match : le match et le slot où il arrive. */
export interface LienPlan {
  cle: string;
  slot: number;
}

export interface PlanMatch {
  /** Identifiant du moteur (`R2-M1`, `W1-M3`, `GF`…) : sert à relier les matchs avant leur écriture. */
  cle: string;
  /** `Match.ordre` : position dans l'étape. Peut avoir des trous, les exempts n'ayant pas de ligne. */
  ordre: number;
  /** `Match.tour`. */
  tour: number;
  /** `Match.groupe` : numéro de poule, `null` hors phase de poules. */
  groupe: number | null;
  /** `Match.bracket`. */
  bracket: CoteArbre | null;
  /** `Match.bestOf`. Pour un FFA, le nombre de manches du lobby. */
  bestOf: number;
  /** `COMPLETED` pour l'exempt d'une ronde suisse, qui n'a rien à jouer ; `SCHEDULED` sinon. */
  statut: "SCHEDULED" | "COMPLETED";
  /**
   * L'inscription à chaque slot, dans l'ordre des slots. `null` : le slot sera rempli par le
   * résultat d'un match précédent.
   */
  slots: (string | null)[];
  /** `Match.matchSuivantVainqueur` et `slotSuivantVainqueur`. */
  vainqueur: LienPlan | null;
  /** `Match.matchSuivantPerdant` et `slotSuivantPerdant`. */
  perdant: LienPlan | null;
}

export interface Plan {
  matchs: PlanMatch[];
}

/** BO d'un tour : l'exception de ce tour si l'admin en a donné une, sinon le BO par défaut. */
export interface BestOfConfig {
  defaut: number;
  parTour?: Record<string, number> | undefined;
}

export const bestOfDuTour = (config: BestOfConfig, tour: number): number =>
  config.parTour?.[String(tour)] ?? config.defaut;

// ---------------------------------------------------------------------------------------
// Élimination simple et double
// ---------------------------------------------------------------------------------------

/** Ce que les arbres à élimination simple et double ont en commun. */
interface MatchArbre {
  readonly id: string;
  readonly round: number;
  readonly order: number;
  /** Absent en élimination simple, où tout est dans le winner bracket. */
  readonly side?: CoteArbre;
  readonly slots: readonly [BracketSlot, BracketSlot];
  readonly bye: boolean;
  readonly winnerTo: BracketLink | null;
  readonly loserTo: BracketLink | null;
}

export interface OptionsArbre {
  /** BO d'un match, selon le tour qu'il aura en base. */
  bestOf: BestOfConfig;
  /**
   * Nombre de tours du winner bracket pour une double élimination. La grande finale est alors
   * rangée au-dessus : tour `winnerRounds + 1`, et `winnerRounds + 2` pour le match de reset.
   * C'est la convention du barème des pronostics, qui lit `Match.tour` pour savoir combien vaut
   * un match. Le moteur, lui, numérote la grande finale 1 dans son propre arbre.
   */
  winnerRounds?: number;
}

/**
 * Traduit un arbre à élimination simple ou double.
 *
 * **Les exempts n'ont pas de ligne `Match`.** Un exempt n'est pas joué : son occupant passe
 * directement au tour suivant. Deux cas selon qui il est :
 *
 * - un participant déjà connu (un seed) est placé tout de suite dans le match où il va ;
 * - un participant pas encore connu (le perdant d'un match du winner bracket, qui entre dans un
 *   match du loser bracket réduit à un exempt) est attendu : le match qui l'enverrait dans
 *   l'exempt l'envoie directement plus loin.
 *
 * Dans les deux cas, on suit les liens à travers les exempts jusqu'au premier vrai match.
 *
 * **Le match de reset de la grande finale n'a aucun lien entrant**, et ses deux slots restent
 * vides à la génération. Le moteur ne le tient pas pour un « match suivant » : il reprend les
 * deux participants de la grande finale, et seulement si le vainqueur du loser bracket la gagne.
 * C'est le calcul de l'état, à partir des résultats, qui désigne ses participants le moment venu.
 */
export function construireArbre(matchs: readonly MatchArbre[], options: OptionsArbre): Plan {
  const parCle = new Map(matchs.map((m) => [m.id, m]));

  /** Là où arrive vraiment un participant envoyé vers `lien` : on traverse les exempts. */
  const resoudre = (lien: BracketLink | null): LienPlan | null => {
    let courant = lien;
    const vus = new Set<string>();
    while (courant !== null) {
      const cible = parCle.get(courant.matchId);
      if (!cible) {
        throw new Error(`Le lien vise un match inconnu : ${courant.matchId}`);
      }
      if (!cible.bye) return { cle: courant.matchId, slot: courant.slot };
      if (vus.has(cible.id)) throw new Error(`Cycle d'exempts autour de ${cible.id}`);
      vus.add(cible.id);
      courant = cible.winnerTo;
    }
    return null;
  };

  const vrais = matchs.filter((m) => !m.bye);
  const occupants = new Map<string, (string | null)[]>(vrais.map((m) => [m.id, [null, null]]));

  const placer = (participant: string, cible: LienPlan) => {
    const slots = occupants.get(cible.cle);
    if (!slots || slots[cible.slot] !== null) {
      throw new Error(`Slot ${cible.slot} de ${cible.cle} déjà occupé ou inexistant`);
    }
    slots[cible.slot] = participant;
  };

  for (const match of vrais) {
    match.slots.forEach((slot, index) => {
      if (slot.type === "SEED") placer(slot.participantId, { cle: match.id, slot: index });
    });
  }

  for (const exempt of matchs.filter((m) => m.bye)) {
    const seed = exempt.slots.find((slot) => slot.type === "SEED");
    if (seed?.type !== "SEED") continue;
    const cible = resoudre(exempt.winnerTo);
    if (cible) placer(seed.participantId, cible);
  }

  const tourDe = (match: MatchArbre): number =>
    match.side === "GRAND_FINAL" ? (options.winnerRounds ?? 0) + match.round : match.round;

  return {
    matchs: vrais.map((match) => {
      const tour = tourDe(match);
      return {
        cle: match.id,
        ordre: match.order,
        tour,
        groupe: null,
        bracket: match.side ?? "WINNER",
        // Le loser bracket reprend les numéros de tour du winner bracket : un BO « du tour 3 »
        // serait ambigu. Il joue donc le BO par défaut, comme le dit la documentation.
        bestOf: match.side === "LOSER" ? options.bestOf.defaut : bestOfDuTour(options.bestOf, tour),
        statut: "SCHEDULED",
        slots: occupants.get(match.id) ?? [null, null],
        vainqueur: resoudre(match.winnerTo),
        perdant: resoudre(match.loserTo),
      };
    }),
  };
}

// ---------------------------------------------------------------------------------------
// Poules, ronde suisse, FFA
// ---------------------------------------------------------------------------------------

/**
 * Les matchs d'une phase de poules. Le participant exempt d'une journée (poule impaire) n'a
 * rien à jouer : il n'a pas de ligne, et sa journée de repos se déduit des matchs de sa poule.
 */
export function construirePoules(stage: GroupStage, bestOf: BestOfConfig): Plan {
  return {
    matchs: stage.matches.map((match) => ({
      cle: match.id,
      ordre: match.order,
      tour: match.round,
      groupe: match.group,
      bracket: null,
      bestOf: bestOfDuTour(bestOf, match.round),
      statut: "SCHEDULED",
      slots: [...match.participants],
      vainqueur: null,
      perdant: null,
    })),
  };
}

/**
 * Une ronde suisse. L'exempt de la ronde (nombre impair de participants) devient un match à
 * **un seul participant**, déjà terminé : le moteur le reconnaît à cela quand on lui redonne
 * les rondes pour classer ou apparier la suivante.
 */
export function construireRondeSuisse(ronde: SwissRound, bestOf: BestOfConfig): Plan {
  const matchs: PlanMatch[] = ronde.matches.map((match) => ({
    cle: match.id,
    ordre: match.order,
    tour: ronde.round,
    groupe: null,
    bracket: null,
    bestOf: bestOfDuTour(bestOf, ronde.round),
    statut: "SCHEDULED",
    slots: [...match.participants],
    vainqueur: null,
    perdant: null,
  }));

  if (ronde.bye !== null) {
    matchs.push({
      cle: `R${ronde.round}-BYE`,
      ordre: Math.max(0, ...ronde.matches.map((match) => match.order)) + 1,
      tour: ronde.round,
      groupe: null,
      bracket: null,
      bestOf: 1,
      statut: "COMPLETED",
      slots: [ronde.bye],
      vainqueur: null,
      perdant: null,
    });
  }
  return { matchs };
}

/**
 * Un FFA : un match par lobby, avec tous ses participants (un slot chacun, dans l'ordre du
 * moteur). `bestOf` porte le nombre de manches du lobby, qui sont toutes jouées.
 */
export function construireFfa(stage: FfaStage): Plan {
  return {
    matchs: stage.lobbies.map((lobby) => ({
      cle: lobby.id,
      ordre: lobby.index,
      tour: 1,
      groupe: null,
      bracket: null,
      bestOf: stage.games,
      statut: "SCHEDULED",
      slots: lobby.participants.map((participant) => participant.participantId),
      vainqueur: null,
      perdant: null,
    })),
  };
}
