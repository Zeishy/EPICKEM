import { err, ok, type Result } from "@epickem/shared";
import type { ParticipantId, SeededParticipant } from "./seeding.ts";

/**
 * FFA (chacun pour soi) : les participants sont répartis en lobbies de K au plus, et chaque
 * lobby joue plusieurs manches. Une manche donne une place à chacun ; le classement cumule
 * les points de placement (et des points bonus, par exemple des éliminations).
 *
 * Dans le modèle de données, un lobby est un `Match` et une manche une `Manche`. Comme pour
 * les autres formats (ADR-003), la génération est faite une fois ; le classement est recalculé
 * à chaque fois depuis les résultats.
 */

/** Identifiant stable d'un lobby : `L2` (2e lobby). */
export type FfaLobbyId = string;

export interface FfaOptions {
  /** Taille maximale d'un lobby (K), 2 au moins. */
  readonly lobbySize: number;
  /** Nombre de manches jouées par chaque lobby, 1 au moins. */
  readonly games: number;
}

export interface FfaLobby {
  readonly id: FfaLobbyId;
  /** Numéro du lobby, de 1 au nombre de lobbies : `Match.ordre`. */
  readonly index: number;
  /** Participants, du meilleur seed au moins bon ; leur position est leur slot. */
  readonly participants: readonly SeededParticipant[];
}

export interface FfaStage {
  readonly lobbies: readonly FfaLobby[];
  /** Nombre de manches par lobby. */
  readonly games: number;
}

export type FfaError =
  | "NOT_ENOUGH_PARTICIPANTS"
  | "INVALID_LOBBY_SIZE"
  | "INVALID_GAME_COUNT"
  | "DUPLICATE_PARTICIPANT"
  | "INVALID_SEEDS";

/**
 * Répartit les participants seedés en ⌈N / K⌉ lobbies par serpentin (1 à L de gauche à
 * droite, L + 1 à 2L de droite à gauche…). Les lobbies ont la même taille à un participant
 * près, et aucun ne dépasse K.
 */
export function generateFfa(
  participants: readonly SeededParticipant[],
  options: FfaOptions,
): Result<FfaStage, FfaError> {
  const { lobbySize, games } = options;
  if (!Number.isInteger(lobbySize) || lobbySize < 2) return err("INVALID_LOBBY_SIZE");
  if (!Number.isInteger(games) || games < 1) return err("INVALID_GAME_COUNT");

  const lobbyCount = Math.ceil(participants.length / lobbySize);
  // Chaque lobby doit compter au moins 2 participants.
  if (participants.length < 2 || Math.floor(participants.length / lobbyCount) < 2) {
    return err("NOT_ENOUGH_PARTICIPANTS");
  }
  if (new Set(participants.map((p) => p.participantId)).size !== participants.length) {
    return err("DUPLICATE_PARTICIPANT");
  }
  const seeds = new Set(participants.map((p) => p.seed));
  const seedsValid =
    seeds.size === participants.length &&
    participants.every(
      (p) => Number.isInteger(p.seed) && p.seed >= 1 && p.seed <= participants.length,
    );
  if (!seedsValid) return err("INVALID_SEEDS");

  const members: SeededParticipant[][] = Array.from({ length: lobbyCount }, () => []);
  [...participants]
    .sort((a, b) => a.seed - b.seed)
    .forEach((participant, i) => {
      const row = Math.floor(i / lobbyCount);
      const position = i % lobbyCount;
      members[row % 2 === 0 ? position : lobbyCount - 1 - position]?.push(participant);
    });

  return ok({
    lobbies: members.map((list, i) => ({ id: `L${i + 1}`, index: i + 1, participants: list })),
    games,
  });
}

/**
 * Résultat d'une manche dans un lobby.
 *
 * - `placements` : la place de chaque participant du lobby, de 1 au nombre de participants.
 *   Des ex aequo partagent une place, et la suivante est sautée (1, 2, 2, 4).
 * - `bonus` : points en plus de ceux du placement (par exemple 1 par élimination). Facultatif.
 */
export interface FfaGameResult {
  readonly placements: Readonly<Record<ParticipantId, number>>;
  readonly bonus?: Readonly<Record<ParticipantId, number>>;
}

/**
 * Critères de départage, quand deux participants ont autant de points :
 *
 * - `WINS` : le plus de manches gagnées (1re place) ;
 * - `COUNTBACK` : le plus de 1res places, puis de 2es places, et ainsi de suite ;
 * - `LAST_GAME` : la meilleure place à la dernière manche jouée par les deux ;
 * - `BONUS` : le plus de points bonus ;
 * - `SEED` : le meilleur seed.
 */
export type FfaTiebreaker = "WINS" | "COUNTBACK" | "LAST_GAME" | "BONUS" | "SEED";

export interface FfaRankingOptions {
  /**
   * Points selon la place : `placementPoints[0]` pour la 1re place, `[1]` pour la 2e…
   * Une place au-delà de la liste rapporte 0 point.
   */
  readonly placementPoints: readonly number[];
  /** Critères de départage, dans l'ordre. Par défaut `WINS`, `COUNTBACK`, `LAST_GAME`. */
  readonly tiebreakers?: readonly FfaTiebreaker[];
}

export interface FfaStanding {
  readonly participantId: ParticipantId;
  /** Rang, de 1 à N. Des ex aequo partagent le même rang, le suivant est sauté (1, 2, 2, 4). */
  readonly rank: number;
  /** Points de placement et points bonus cumulés : `MatchParticipant.score`. */
  readonly points: number;
  readonly bonus: number;
  /** Places obtenues, manche par manche. */
  readonly placements: readonly number[];
  readonly wins: number;
  /** Lobby du participant. */
  readonly lobby: number;
}

export interface FfaLobbyRanking {
  readonly lobby: number;
  /** Classement du lobby : son rang est `MatchParticipant.placement`. */
  readonly standings: readonly FfaStanding[];
  readonly gamesPlayed: number;
  /** Vrai quand toutes les manches du lobby sont jouées. */
  readonly completed: boolean;
}

export interface FfaRanking {
  readonly lobbies: readonly FfaLobbyRanking[];
  /**
   * Tous les participants, classés ensemble avec les mêmes critères. Utile quand les lobbies
   * jouent le même nombre de manches dans les mêmes conditions ; sinon, préférer le classement
   * de chaque lobby.
   */
  readonly overall: readonly FfaStanding[];
  readonly completed: boolean;
}

export type FfaResultErrorCode =
  /** Les résultats visent un lobby qui n'existe pas. */
  | "UNKNOWN_MATCH"
  /** Plus de manches que prévu. */
  | "TOO_MANY_GAMES"
  /** Une manche ne donne pas une place à exactement chaque participant du lobby. */
  | "RESULT_MISMATCH"
  /** Place non entière, hors de 1 à la taille du lobby, ou incohérente (1, 1, 2 au lieu de 1, 1, 3). */
  | "INVALID_PLACEMENT"
  /** Points de placement ou bonus qui ne sont pas des nombres finis. */
  | "INVALID_NUMBER"
  /** Un critère de départage apparaît deux fois. */
  | "DUPLICATE_CRITERION";

export interface FfaResultError {
  readonly code: FfaResultErrorCode;
  /** Le lobby fautif, quand l'erreur vient d'un résultat. */
  readonly matchId?: FfaLobbyId;
  /** Numéro de la manche fautive (à partir de 1). */
  readonly game?: number;
}

const DEFAULT_TIEBREAKERS: readonly FfaTiebreaker[] = ["WINS", "COUNTBACK", "LAST_GAME"];

/** Classe chaque lobby, et l'ensemble des participants, à partir des résultats des manches. */
export function rankFfa(
  stage: FfaStage,
  results: Readonly<Record<FfaLobbyId, readonly FfaGameResult[]>>,
  options: FfaRankingOptions,
): Result<FfaRanking, FfaResultError> {
  const tiebreakers = options.tiebreakers ?? DEFAULT_TIEBREAKERS;
  if (new Set(tiebreakers).size !== tiebreakers.length) {
    return err({ code: "DUPLICATE_CRITERION" });
  }
  if (!options.placementPoints.every(Number.isFinite)) return err({ code: "INVALID_NUMBER" });

  const byId = new Map(stage.lobbies.map((l) => [l.id, l]));
  for (const matchId of Object.keys(results)) {
    if (!byId.has(matchId)) return err({ code: "UNKNOWN_MATCH", matchId });
  }

  const seeds = new Map<ParticipantId, number>();
  const lines: Line[] = [];
  const lobbies: { lobby: number; lines: Line[]; gamesPlayed: number }[] = [];

  for (const lobby of stage.lobbies) {
    const games = results[lobby.id] ?? [];
    if (games.length > stage.games) return err({ code: "TOO_MANY_GAMES", matchId: lobby.id });

    const lobbyLines = lobby.participants.map((p) => {
      seeds.set(p.participantId, p.seed);
      return {
        participantId: p.participantId,
        lobby: lobby.index,
        points: 0,
        bonus: 0,
        placements: [] as number[],
      };
    });

    for (const [g, game] of games.entries()) {
      const checked = checkGame(lobby, game);
      if (!checked.ok) return err({ code: checked.error, matchId: lobby.id, game: g + 1 });
      for (const line of lobbyLines) {
        const placement = game.placements[line.participantId] ?? 0;
        const bonus = game.bonus?.[line.participantId] ?? 0;
        line.placements.push(placement);
        line.bonus += bonus;
        line.points += (options.placementPoints[placement - 1] ?? 0) + bonus;
      }
    }

    lines.push(...lobbyLines);
    lobbies.push({ lobby: lobby.index, lines: lobbyLines, gamesPlayed: games.length });
  }

  const lobbyRankings = lobbies.map(({ lobby, lines: lobbyLines, gamesPlayed }) => ({
    lobby,
    standings: rank(lobbyLines, tiebreakers, seeds),
    gamesPlayed,
    completed: gamesPlayed === stage.games,
  }));

  return ok({
    lobbies: lobbyRankings,
    overall: rank(lines, tiebreakers, seeds),
    completed: lobbyRankings.every((l) => l.completed),
  });
}

interface Line {
  readonly participantId: ParticipantId;
  readonly lobby: number;
  points: number;
  bonus: number;
  readonly placements: number[];
}

function checkGame(
  lobby: FfaLobby,
  game: FfaGameResult,
): Result<void, "RESULT_MISMATCH" | "INVALID_PLACEMENT" | "INVALID_NUMBER"> {
  const ids = lobby.participants.map((p) => p.participantId);
  const placed = Object.keys(game.placements);
  if (placed.length !== ids.length || !ids.every((id) => placed.includes(id))) {
    return err("RESULT_MISMATCH");
  }
  const bonusIds = Object.keys(game.bonus ?? {});
  if (!bonusIds.every((id) => ids.includes(id))) return err("RESULT_MISMATCH");
  if (!Object.values(game.bonus ?? {}).every(Number.isFinite)) return err("INVALID_NUMBER");

  const values = Object.values(game.placements);
  for (const placement of values) {
    if (!Number.isInteger(placement) || placement < 1 || placement > ids.length) {
      return err("INVALID_PLACEMENT");
    }
    // Place cohérente : exactement `placement - 1` participants font mieux.
    if (values.filter((other) => other < placement).length !== placement - 1) {
      return err("INVALID_PLACEMENT");
    }
  }
  return ok(undefined);
}

/** Compare deux participants sur un critère : négatif si `a` passe devant. */
function compare(
  a: Line,
  b: Line,
  criterion: FfaTiebreaker,
  seeds: ReadonlyMap<ParticipantId, number>,
): number {
  switch (criterion) {
    case "WINS":
      return winsOf(b) - winsOf(a);
    case "COUNTBACK": {
      const size = Math.max(...a.placements, ...b.placements, 0);
      for (let place = 1; place <= size; place++) {
        const diff = countOf(b, place) - countOf(a, place);
        if (diff !== 0) return diff;
      }
      return 0;
    }
    case "LAST_GAME": {
      const last = Math.min(a.placements.length, b.placements.length) - 1;
      if (last < 0) return 0;
      return (a.placements[last] ?? 0) - (b.placements[last] ?? 0);
    }
    case "BONUS":
      return b.bonus - a.bonus;
    case "SEED":
      return (seeds.get(a.participantId) ?? Infinity) - (seeds.get(b.participantId) ?? Infinity);
  }
}

const winsOf = (line: Line) => countOf(line, 1);
const countOf = (line: Line, place: number) => line.placements.filter((p) => p === place).length;

function rank(
  lines: readonly Line[],
  tiebreakers: readonly FfaTiebreaker[],
  seeds: ReadonlyMap<ParticipantId, number>,
): FfaStanding[] {
  const order = (a: Line, b: Line) => {
    if (a.points !== b.points) return b.points - a.points;
    for (const criterion of tiebreakers) {
      const diff = compare(a, b, criterion, seeds);
      if (diff !== 0) return diff;
    }
    return 0;
  };
  // Tri stable : les ex aequo complets restent dans l'ordre des seeds.
  const sorted = [...lines].sort(
    (a, b) =>
      order(a, b) ||
      (seeds.get(a.participantId) ?? Infinity) - (seeds.get(b.participantId) ?? Infinity),
  );

  let rankValue = 0;
  return sorted.map((line, i) => {
    const previous = sorted[i - 1];
    if (previous === undefined || order(previous, line) !== 0) rankValue = i + 1;
    return {
      participantId: line.participantId,
      rank: rankValue,
      points: line.points,
      bonus: line.bonus,
      placements: [...line.placements],
      wins: winsOf(line),
      lobby: line.lobby,
    };
  });
}
