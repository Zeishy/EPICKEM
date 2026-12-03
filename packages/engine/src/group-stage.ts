import { err, ok, type Result } from "@epickem/shared";
import type { ParticipantId, SeededParticipant } from "./seeding.ts";
import {
  rankParticipants,
  type MatchRecord,
  type MatchScoring,
  type RankingError,
  type Standing,
  type TiebreakCriterion,
} from "./tiebreak.ts";

/**
 * Phase de poules (round robin) : répartition en serpentin, calendrier de Berger, classement.
 *
 * Comme pour les autres formats (ADR-003), la génération est faite une fois ; le classement
 * est recalculé à chaque fois depuis les résultats.
 */

/** Identifiant stable d'un match : `G2-R3-M1` (poule 2, journée 3, 1er match de la journée). */
export type GroupMatchId = string;

export interface GroupStageOptions {
  /** Nombre de poules. Chaque poule doit compter au moins 2 participants. */
  readonly groupCount: number;
  /** 2 pour un aller-retour : la phase retour rejoue les journées, domicile et extérieur inversés. */
  readonly legs?: 1 | 2;
}

export interface GroupBye {
  readonly round: number;
  readonly participantId: ParticipantId;
}

export interface Group {
  /** Numéro de poule, de 1 au nombre de poules (A = 1, B = 2…). */
  readonly index: number;
  /** Participants de la poule, du meilleur seed au moins bon ; `seed` reste le seed de l'étape. */
  readonly participants: readonly SeededParticipant[];
  /** Journées de la poule. */
  readonly rounds: number;
  /** Participant exempt à chaque journée, quand la poule a un nombre impair de participants. */
  readonly byes: readonly GroupBye[];
}

export interface GroupMatch {
  readonly id: GroupMatchId;
  /** Numéro de la poule. */
  readonly group: number;
  /** Journée, de 1 au nombre de journées de la poule : `Match.tour`. */
  readonly round: number;
  /** Position dans l'étape, de 1 au nombre de matchs : `Match.ordre`. */
  readonly order: number;
  /** Domicile (slot 0) puis extérieur (slot 1), selon la table de Berger. */
  readonly participants: readonly [ParticipantId, ParticipantId];
}

export interface GroupStage {
  readonly groups: readonly Group[];
  /** Tous les matchs, journée par journée, poule par poule : triés par `order`. */
  readonly matches: readonly GroupMatch[];
  /** Nombre de journées de la plus grande poule. */
  readonly rounds: number;
}

export type GroupStageError =
  "NOT_ENOUGH_PARTICIPANTS" | "INVALID_GROUP_COUNT" | "DUPLICATE_PARTICIPANT" | "INVALID_SEEDS";

/**
 * Répartit les participants seedés en poules par serpentin : 1 à G de gauche à droite, puis
 * G + 1 à 2G de droite à gauche, et ainsi de suite. Avec 3 poules : A = 1, 6, 7 ; B = 2, 5, 8 ;
 * C = 3, 4, 9. Les poules ont la même taille à un participant près.
 */
export function snakeGroups(
  participants: readonly SeededParticipant[],
  groupCount: number,
): SeededParticipant[][] {
  const groups: SeededParticipant[][] = Array.from({ length: groupCount }, () => []);
  const sorted = [...participants].sort((a, b) => a.seed - b.seed);
  sorted.forEach((participant, i) => {
    const row = Math.floor(i / groupCount);
    const position = i % groupCount;
    groups[row % 2 === 0 ? position : groupCount - 1 - position]?.push(participant);
  });
  return groups;
}

/**
 * Table de Berger pour `count` participants (numérotés de 0 à count - 1, 0 étant le meilleur
 * seed). Avec un nombre impair, un participant fictif est ajouté : son adversaire est exempt.
 * Renvoie, pour chaque journée, les paires [domicile, extérieur] ; `null` désigne l'exempt.
 */
export function bergerRounds(count: number): [number | null, number | null][][] {
  const n = count % 2 === 0 ? count : count + 1;
  const m = n - 1;
  // Numérotation de Berger : 1 à n, n étant le participant fixe (ou l'exempt).
  const player = (k: number) => ((((k - 1) % m) + m) % m) + 1;
  const toIndex = (number: number): number | null => (number > count ? null : number - 1);

  const rounds: [number | null, number | null][][] = [];
  for (let round = 1; round <= m; round++) {
    const pivot = player(1 + (round - 1) * (n / 2));
    const pairs: [number | null, number | null][] = [
      round % 2 === 1 ? [toIndex(pivot), toIndex(n)] : [toIndex(n), toIndex(pivot)],
    ];
    for (let j = 1; j < n / 2; j++) {
      pairs.push([toIndex(player(pivot + j)), toIndex(player(pivot - j))]);
    }
    rounds.push(pairs);
  }
  return rounds;
}

/** Génère les poules et leur calendrier à partir des participants seedés. */
export function generateGroupStage(
  participants: readonly SeededParticipant[],
  options: GroupStageOptions,
): Result<GroupStage, GroupStageError> {
  const { groupCount } = options;
  const legs = options.legs ?? 1;
  if (!Number.isInteger(groupCount) || groupCount < 1) return err("INVALID_GROUP_COUNT");
  if (participants.length < 2 * groupCount) return err("NOT_ENOUGH_PARTICIPANTS");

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

  const groups: Group[] = [];
  const byRound = new Map<number, Omit<GroupMatch, "order">[]>();

  snakeGroups(participants, groupCount).forEach((members, i) => {
    const index = i + 1;
    const table = bergerRounds(members.length);
    const legRounds = table.length;
    const byes: GroupBye[] = [];

    for (let leg = 0; leg < legs; leg++) {
      table.forEach((pairs, r) => {
        const round = leg * legRounds + r + 1;
        let position = 0;
        for (const [home, away] of pairs) {
          if (home === null || away === null) {
            const present = home ?? away;
            const member = present === null ? undefined : members[present];
            if (member !== undefined) byes.push({ round, participantId: member.participantId });
            continue;
          }
          const a = members[home]?.participantId ?? "";
          const b = members[away]?.participantId ?? "";
          const list = byRound.get(round) ?? [];
          list.push({
            id: `G${index}-R${round}-M${++position}`,
            group: index,
            round,
            participants: leg === 0 ? [a, b] : [b, a],
          });
          byRound.set(round, list);
        }
      });
    }

    groups.push({ index, participants: members, rounds: legRounds * legs, byes });
  });

  const rounds = Math.max(...groups.map((g) => g.rounds));
  const matches: GroupMatch[] = [];
  for (let round = 1; round <= rounds; round++) {
    for (const match of byRound.get(round) ?? []) {
      matches.push({ ...match, order: matches.length + 1 });
    }
  }

  return ok({ groups, matches, rounds });
}

/**
 * Résultat d'un match de poule.
 *
 * - `PLAYED` : manches gagnées par chacun ; une égalité est un match nul.
 * - `FORFEIT` : le participant nommé déclare forfait (ou est disqualifié). Il est compté
 *   comme une défaite 0-1 en manches.
 */
export type GroupResult =
  | { readonly type: "PLAYED"; readonly games: Readonly<Record<ParticipantId, number>> }
  | { readonly type: "FORFEIT"; readonly forfeitedBy: ParticipantId };

export interface GroupRankingOptions {
  /** Barème d'un match : points pour une victoire, un nul, une défaite. */
  readonly scoring: MatchScoring;
  /** Critères de départage, dans l'ordre (voir `rankParticipants`). */
  readonly tiebreakers: readonly TiebreakCriterion[];
}

export interface GroupStanding extends Standing {
  readonly played: number;
  readonly wins: number;
  readonly draws: number;
  readonly losses: number;
}

export interface GroupRanking {
  readonly group: number;
  /** Classement de la poule, du 1er au dernier (voir `rankParticipants` pour les ex aequo). */
  readonly standings: readonly GroupStanding[];
  /** Vrai quand tous les matchs de la poule ont un résultat. */
  readonly completed: boolean;
}

export type GroupResultErrorCode =
  /** Un résultat vise un match qui n'existe pas. */
  | "UNKNOWN_MATCH"
  /** Les participants du résultat ne sont pas ceux du match. */
  | "RESULT_MISMATCH"
  /** Manches négatives ou non entières. */
  | "INVALID_RESULT"
  /** Barème ou critères de départage invalides (voir `rankParticipants`). */
  | RankingError;

export interface GroupResultError {
  readonly code: GroupResultErrorCode;
  /** Le match fautif, quand l'erreur vient d'un résultat. */
  readonly matchId?: GroupMatchId;
}

/** Classe chaque poule à partir des résultats, avec le barème et les critères de départage. */
export function rankGroups(
  stage: GroupStage,
  results: Readonly<Record<GroupMatchId, GroupResult>>,
  options: GroupRankingOptions,
): Result<GroupRanking[], GroupResultError> {
  const byId = new Map(stage.matches.map((m) => [m.id, m]));
  const records = new Map<number, MatchRecord[]>();

  for (const [matchId, result] of Object.entries(results)) {
    const match = byId.get(matchId);
    if (match === undefined) return err({ code: "UNKNOWN_MATCH", matchId });
    const record = toRecord(match, result);
    if (!record.ok) return err({ code: record.error, matchId });
    const list = records.get(match.group) ?? [];
    list.push(record.value);
    records.set(match.group, list);
  }

  const rankings: GroupRanking[] = [];
  for (const group of stage.groups) {
    const matches = records.get(group.index) ?? [];
    const ids = group.participants.map((p) => p.participantId);
    const tally = new Map(ids.map((id) => [id, { played: 0, wins: 0, draws: 0, losses: 0 }]));
    const points: Record<ParticipantId, number> = {};
    for (const id of ids) points[id] = 0;

    for (const { participants, games } of matches) {
      const [a, b] = participants;
      const [ga, gb] = games;
      for (const [id, own, other] of [
        [a, ga, gb],
        [b, gb, ga],
      ] as const) {
        const line = tally.get(id);
        if (line === undefined) continue;
        line.played++;
        if (own > other) {
          line.wins++;
          points[id] = (points[id] ?? 0) + options.scoring.win;
        } else if (own === other) {
          line.draws++;
          points[id] = (points[id] ?? 0) + options.scoring.draw;
        } else {
          line.losses++;
          points[id] = (points[id] ?? 0) + options.scoring.loss;
        }
      }
    }

    const ranked = rankParticipants({
      participants: ids,
      points,
      matches,
      tiebreakers: options.tiebreakers,
      scoring: options.scoring,
      seeds: Object.fromEntries(group.participants.map((p) => [p.participantId, p.seed])),
    });
    if (!ranked.ok) return err({ code: ranked.error });

    const total = stage.matches.filter((m) => m.group === group.index).length;
    rankings.push({
      group: group.index,
      standings: ranked.value.map((standing) => ({
        ...standing,
        ...(tally.get(standing.participantId) ?? { played: 0, wins: 0, draws: 0, losses: 0 }),
      })),
      completed: matches.length === total,
    });
  }

  return ok(rankings);
}

function toRecord(
  match: GroupMatch,
  result: GroupResult,
): Result<MatchRecord, "RESULT_MISMATCH" | "INVALID_RESULT"> {
  const [a, b] = match.participants;
  if (result.type === "FORFEIT") {
    if (result.forfeitedBy === a) return ok({ participants: [a, b], games: [0, 1] });
    if (result.forfeitedBy === b) return ok({ participants: [a, b], games: [1, 0] });
    return err("RESULT_MISMATCH");
  }
  const ids = Object.keys(result.games);
  if (ids.length !== 2 || !ids.includes(a) || !ids.includes(b)) return err("RESULT_MISMATCH");
  const games = [result.games[a] ?? -1, result.games[b] ?? -1] as const;
  if (!games.every((g) => Number.isInteger(g) && g >= 0)) return err("INVALID_RESULT");
  return ok({ participants: [a, b], games });
}
