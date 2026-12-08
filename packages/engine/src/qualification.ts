import { err, ok, type Result } from "@epickem/shared";
import type { ParticipantId, SeededParticipant } from "./seeding.ts";

/**
 * Qualifications entre étapes : à partir du classement final d'une étape, choisir qui passe
 * à l'étape suivante et avec quel seed.
 *
 * L'entrée est commune à tous les formats : une liste de groupes classés. Une phase de poules
 * en donne un par poule (le résultat de `rankGroups` convient tel quel) ; une ronde suisse,
 * une élimination ou un classement FFA global en donnent un seul (`asSingleGroup`) ; un FFA
 * par lobby en donne un par lobby (`fromFfaLobbies`).
 *
 * Les seeds produits alimentent directement les générateurs de l'étape suivante
 * (`generateSingleElimination`, `generateDoubleElimination`, `generateGroupStage`…).
 */

export interface QualificationStanding {
  readonly participantId: ParticipantId;
  /** Rang dans le groupe, ex aequo partagés (1, 2, 2, 4). `null` : classement pas terminé. */
  readonly rank: number | null;
  /** Points, quand le format en donne : servent à départager les groupes entre eux. */
  readonly points?: number;
}

export interface QualificationGroup {
  /** Numéro du groupe (poule, lobby), de 1 au nombre de groupes. */
  readonly group: number;
  /** Classement du groupe, du 1er au dernier. */
  readonly standings: readonly QualificationStanding[];
}

/**
 * - `BY_RANK` : seeding issu du classement. Tous les 1ers d'abord, puis tous les 2es, etc.
 *   Entre participants de même rang, le plus de points passe devant (si chaque groupe en
 *   donne), puis le groupe au plus petit numéro.
 * - `CROSS` : placement croisé pour un tableau à élimination, avec 2 qualifiés par groupe :
 *   au premier tour, le 1er d'un groupe affronte le 2e d'un autre (1er A contre 2e B, 1er B
 *   contre 2e A…), et deux qualifiés d'un même groupe ne peuvent se retrouver qu'en finale.
 */
export type QualificationSeeding = "BY_RANK" | "CROSS";

export interface QualificationOptions {
  /** Nombre de qualifiés par groupe : les K premiers. */
  readonly perGroup: number;
  /** Méthode de seeding pour l'étape suivante. Par défaut `BY_RANK`. */
  readonly seeding?: QualificationSeeding;
  /**
   * Ex aequo à la limite de qualification (un 2e et un 3e à égalité pour 2 places) :
   * `ERROR` (par défaut) refuse, pour que l'organisateur tranche ; `ORDER` suit l'ordre du
   * classement fourni, déjà départagé par le seed dans les formats du moteur.
   */
  readonly tiesAtCutoff?: "ERROR" | "ORDER";
}

export interface QualifiedParticipant {
  readonly participantId: ParticipantId;
  /** Groupe d'origine. */
  readonly group: number;
  /** Rang dans le groupe d'origine. */
  readonly rank: number;
  /** Seed pour l'étape suivante, de 1 au nombre de qualifiés. */
  readonly seed: number;
}

export interface Qualification {
  /** Qualifiés seedés, prêts pour le générateur de l'étape suivante, triés par seed. */
  readonly participants: readonly SeededParticipant[];
  /** Les mêmes, avec leur groupe et leur rang d'origine. */
  readonly qualified: readonly QualifiedParticipant[];
  /** Participants non qualifiés, groupe par groupe, dans l'ordre du classement. */
  readonly eliminated: readonly ParticipantId[];
}

export type QualificationErrorCode =
  | "NO_GROUPS"
  /** Nombre de qualifiés par groupe non entier, inférieur à 1, ou plus grand qu'un groupe. */
  | "INVALID_QUALIFIER_COUNT"
  /** Moins de 2 qualifiés au total : pas d'étape suivante possible. */
  | "NOT_ENOUGH_QUALIFIERS"
  /** Deux groupes portent le même numéro, ou un participant apparaît deux fois. */
  | "DUPLICATE_PARTICIPANT"
  /** Un groupe a encore des participants sans rang : l'étape n'est pas terminée. */
  | "RANKING_INCOMPLETE"
  /** Des ex aequo se partagent la dernière place qualificative d'un groupe. */
  | "TIE_AT_CUTOFF"
  /**
   * Placement croisé impossible : il demande 2 qualifiés par groupe et un nombre de groupes
   * puissance de 2 (1, 2, 4, 8…), pour un tableau sans exempt.
   */
  | "CROSS_NOT_APPLICABLE";

export interface QualificationError {
  readonly code: QualificationErrorCode;
  /** Le groupe en cause, quand l'erreur en vient. */
  readonly group?: number;
}

/** Un classement unique (ronde suisse, élimination, FFA global) vu comme un seul groupe. */
export function asSingleGroup(standings: readonly QualificationStanding[]): QualificationGroup[] {
  return [{ group: 1, standings }];
}

/** Un FFA classé par lobby : un groupe par lobby. */
export function fromFfaLobbies(
  lobbies: readonly {
    readonly lobby: number;
    readonly standings: readonly QualificationStanding[];
  }[],
): QualificationGroup[] {
  return lobbies.map(({ lobby, standings }) => ({ group: lobby, standings }));
}

/** Sélectionne les K premiers de chaque groupe et leur attribue un seed pour l'étape suivante. */
export function qualify(
  groups: readonly QualificationGroup[],
  options: QualificationOptions,
): Result<Qualification, QualificationError> {
  const { perGroup } = options;
  const seeding = options.seeding ?? "BY_RANK";
  const tiesAtCutoff = options.tiesAtCutoff ?? "ERROR";

  if (groups.length === 0) return err({ code: "NO_GROUPS" });
  const smallest = Math.min(...groups.map((g) => g.standings.length));
  if (!Number.isInteger(perGroup) || perGroup < 1 || perGroup > smallest) {
    return err({ code: "INVALID_QUALIFIER_COUNT" });
  }
  if (perGroup * groups.length < 2) return err({ code: "NOT_ENOUGH_QUALIFIERS" });

  const ids = groups.flatMap((g) => g.standings.map((s) => s.participantId));
  if (
    new Set(ids).size !== ids.length ||
    new Set(groups.map((g) => g.group)).size !== groups.length
  ) {
    return err({ code: "DUPLICATE_PARTICIPANT" });
  }

  const ordered = [...groups].sort((a, b) => a.group - b.group);
  const picked: {
    standing: QualificationStanding & { rank: number };
    group: number;
    position: number;
  }[] = [];
  const eliminated: ParticipantId[] = [];

  for (const { group, standings } of ordered) {
    if (standings.some((s) => s.rank === null)) return err({ code: "RANKING_INCOMPLETE", group });
    // Classement trié par rang ; à rang égal, l'ordre fourni est conservé.
    const sorted = standings
      .map((s, i) => ({ s: s as QualificationStanding & { rank: number }, i }))
      .sort((a, b) => a.s.rank - b.s.rank || a.i - b.i);

    const last = sorted[perGroup - 1];
    const next = sorted[perGroup];
    if (tiesAtCutoff === "ERROR" && last !== undefined && next !== undefined) {
      if (last.s.rank === next.s.rank) return err({ code: "TIE_AT_CUTOFF", group });
    }

    sorted.forEach(({ s }, position) => {
      if (position < perGroup) picked.push({ standing: s, group, position });
      else eliminated.push(s.participantId);
    });
  }

  let order: typeof picked;
  if (seeding === "CROSS") {
    const count = ordered.length;
    const powerOfTwo = (count & (count - 1)) === 0;
    if (perGroup !== 2 || !powerOfTwo) return err({ code: "CROSS_NOT_APPLICABLE" });
    order = crossOrder(picked, count);
  } else {
    const everyGroupHasPoints = picked.every((p) => p.standing.points !== undefined);
    // Par position dans le groupe (1ers, puis 2es…), puis points, puis numéro de groupe.
    order = [...picked].sort(
      (a, b) =>
        a.position - b.position ||
        (everyGroupHasPoints ? (b.standing.points ?? 0) - (a.standing.points ?? 0) : 0) ||
        a.group - b.group,
    );
  }

  const qualified = order.map((p, i) => ({
    participantId: p.standing.participantId,
    group: p.group,
    rank: p.standing.rank,
    seed: i + 1,
  }));
  return ok({
    participants: qualified.map(({ participantId, seed }) => ({ participantId, seed })),
    qualified,
    eliminated,
  });
}

/**
 * Placement croisé pour G groupes (puissance de 2) et 2 qualifiés par groupe : les 1ers
 * prennent les seeds 1 à G dans l'ordre des groupes ; le 2e du groupe i prend le seed opposé,
 * au premier tour, au 1er du groupe partenaire (A et B, C et D…). Dans l'ordre standard du
 * tableau (seed s contre seed 2G + 1 - s), cela donne 1er A - 2e B, 1er B - 2e A, etc.
 */
function crossOrder<T extends { group: number; position: number }>(
  picked: readonly T[],
  count: number,
): T[] {
  const groupIndex = new Map(
    [...new Set(picked.map((p) => p.group))].sort((a, b) => a - b).map((g, i) => [g, i]),
  );
  const seedOf = (p: T) => {
    const index = groupIndex.get(p.group) ?? 0;
    if (p.position === 0) return index + 1;
    const partner = count === 1 ? 0 : index ^ 1;
    return 2 * count + 1 - (partner + 1);
  };
  return [...picked].sort((a, b) => seedOf(a) - seedOf(b));
}
