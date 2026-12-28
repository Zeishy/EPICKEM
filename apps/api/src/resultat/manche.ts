/**
 * Les manches d'un match : valider une saisie, puis dire où en est le match.
 *
 * Fonctions pures, sans base ni Nest. Elles ne connaissent que des identifiants de participants
 * (ceux de `MatchParticipant`) et des places : tout ce qui touche au moteur ou à la base est ailleurs.
 */

export interface ErreurManche {
  code: string;
  message: string;
  field?: string;
}

export type Resultat<T> = { ok: true; valeur: T } | { ok: false; erreur: ErreurManche };

const ko = (
  code: string,
  message: string,
  field?: string,
): { ok: false; erreur: ErreurManche } => ({
  ok: false,
  erreur: { code, message, ...(field !== undefined && { field }) },
});

// ---------------------------------------------------------------------------------------
// Une manche
// ---------------------------------------------------------------------------------------

export interface EntreeParticipant {
  participantId: string;
  placement?: number | undefined;
  score?: number | undefined;
}

export interface ResultatManche {
  participantId: string;
  placement: number;
  score: number | null;
}

export interface OptionsManche {
  /** Élimination : une manche nulle (même place pour les deux) n'a pas de sens, aucun ne passe. */
  interdireNul: boolean;
}

/**
 * Une place est cohérente quand exactement `place - 1` participants font mieux : 1, 2, 2, 4 est
 * valide, 1, 1, 2 non. C'est la règle du moteur pour les manches d'un FFA ; elle vaut aussi pour
 * un duel (1-2, 2-1 et 1-1 pour une nulle, mais pas 2-2).
 */
function placesCoherentes(places: readonly number[]): boolean {
  return places.every(
    (place) =>
      Number.isInteger(place) &&
      place >= 1 &&
      place <= places.length &&
      places.filter((autre) => autre < place).length === place - 1,
  );
}

/**
 * Valide la saisie d'une manche et en tire, pour chaque participant, sa place et son score.
 *
 * - tous les participants du match, chacun une fois : ni absent, ni inconnu, ni en double ;
 * - la place de chacun, ou à défaut son score : sans places, elles se déduisent des scores, le
 *   plus haut score étant le mieux placé. Pour un jeu où le plus petit score gagne (un temps de
 *   course), on donne les places, et le score est seulement enregistré ;
 * - des places cohérentes (voir `placesCoherentes`) ;
 * - pas de manche nulle en élimination.
 */
export function normaliserManche(
  participants: readonly string[],
  entrees: readonly EntreeParticipant[],
  options: OptionsManche,
): Resultat<ResultatManche[]> {
  const nommes = entrees.map((entree) => entree.participantId);
  if (new Set(nommes).size !== nommes.length) {
    return ko(
      "PARTICIPANT_EN_DOUBLE",
      "Un participant ne peut figurer qu'une fois dans une manche",
    );
  }
  const connus = new Set(participants);
  const inconnu = nommes.find((id) => !connus.has(id));
  if (inconnu !== undefined) {
    return ko("PARTICIPANT_INCONNU", `« ${inconnu} » ne joue pas ce match`, "resultats");
  }
  if (nommes.length !== participants.length) {
    return ko(
      "PARTICIPANT_MANQUANT",
      `La manche doit donner un résultat à chacun des ${participants.length} participants du match`,
      "resultats",
    );
  }

  const avecPlace = entrees.filter((entree) => entree.placement !== undefined).length;
  const avecScore = entrees.filter((entree) => entree.score !== undefined).length;

  let places: number[];
  if (avecPlace === entrees.length) {
    places = entrees.map((entree) => entree.placement ?? 0);
  } else if (avecPlace === 0 && avecScore === entrees.length) {
    // Le plus haut score est la place 1 ; des scores égaux partagent leur place.
    places = entrees.map(
      (entree) => 1 + entrees.filter((autre) => (autre.score ?? 0) > (entree.score ?? 0)).length,
    );
  } else {
    return ko(
      "RESULTAT_INCOMPLET",
      "Donnez la place de chaque participant, ou le score de chacun : pas un mélange des deux",
      "resultats",
    );
  }

  if (!placesCoherentes(places)) {
    return ko(
      "PLACES_INCOHERENTES",
      "Les places ne sont pas cohérentes : une place est le nombre de participants qui font mieux, plus un (1, 2, 2, 4 est valide, 1, 1, 2 non)",
      "resultats",
    );
  }
  if (options.interdireNul && new Set(places).size < places.length) {
    return ko(
      "MANCHE_NULLE_INTERDITE",
      "Une manche nulle n'est pas possible dans une élimination : un des deux doit passer",
      "resultats",
    );
  }

  return {
    ok: true,
    valeur: entrees.map((entree, i) => ({
      participantId: entree.participantId,
      placement: places[i] ?? 0,
      score: entree.score ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------------------
// Un match
// ---------------------------------------------------------------------------------------

/** Les places données à une manche : participant → place. */
export interface MancheJouee {
  numero: number;
  places: Readonly<Record<string, number>>;
}

export interface EvaluationMatch {
  /** Manches gagnées par chaque participant. Une manche nulle ne compte pour personne. */
  victoires: Record<string, number>;
  manchesJouees: number;
  termine: boolean;
  /** Le vainqueur d'un duel terminé. `null` si le match n'est pas fini, ou nul. */
  vainqueur: string | null;
  /** Un duel terminé sans vainqueur : autant de manches gagnées de chaque côté. */
  nul: boolean;
}

/**
 * Où en est un match, d'après ses manches.
 *
 * - **Duel** : un match en `bestOf` manches est décidé dès qu'un participant en a gagné la
 *   majorité (2 sur 3, 3 sur 5). À défaut, il se termine quand toutes les manches sont jouées :
 *   c'est ainsi qu'un nul (une partie d'échecs nulle) clôt un match.
 * - **Lobby** (FFA) : toutes les manches sont jouées, il n'y a pas de majorité à atteindre.
 *   Il n'y a pas de vainqueur de match : le classement le dira.
 */
export function evaluerMatch(
  participants: readonly string[],
  bestOf: number,
  manches: readonly MancheJouee[],
): EvaluationMatch {
  const duel = participants.length === 2;
  const victoires = Object.fromEntries(participants.map((id) => [id, 0]));

  for (const manche of manches) {
    if (duel) {
      const [a, b] = participants;
      const placeA = manche.places[a ?? ""] ?? 0;
      const placeB = manche.places[b ?? ""] ?? 0;
      if (placeA < placeB && a !== undefined) victoires[a] = (victoires[a] ?? 0) + 1;
      if (placeB < placeA && b !== undefined) victoires[b] = (victoires[b] ?? 0) + 1;
    } else {
      for (const id of participants) {
        if (manche.places[id] === 1) victoires[id] = (victoires[id] ?? 0) + 1;
      }
    }
  }

  const manchesJouees = manches.length;
  const majorite = Math.ceil(bestOf / 2);
  const termine = duel
    ? Object.values(victoires).some((n) => n >= majorite) || manchesJouees >= bestOf
    : manchesJouees >= bestOf;

  let vainqueur: string | null = null;
  if (duel && termine) {
    const [a, b] = participants;
    const va = victoires[a ?? ""] ?? 0;
    const vb = victoires[b ?? ""] ?? 0;
    if (va > vb) vainqueur = a ?? null;
    if (vb > va) vainqueur = b ?? null;
  }
  return {
    victoires,
    manchesJouees,
    termine,
    vainqueur,
    nul: duel && termine && vainqueur === null,
  };
}

/**
 * Vérifie que les manches se suivent sans qu'aucune ne soit jouée après la fin du match.
 *
 * Utile à une correction : si la manche 2 d'un BO3 est corrigée en victoire pour celui qui avait
 * déjà gagné la 1re, le match était fini et la manche 3 n'aurait pas dû être jouée.
 * Renvoie le numéro de la première manche en trop, ou `null`.
 */
export function premiereMancheEnTrop(
  participants: readonly string[],
  bestOf: number,
  manches: readonly MancheJouee[],
): number | null {
  const triees = [...manches].sort((a, b) => a.numero - b.numero);
  for (let i = 1; i < triees.length; i++) {
    const avant = evaluerMatch(participants, bestOf, triees.slice(0, i));
    if (avant.termine) return triees[i]?.numero ?? null;
  }
  return null;
}
