import { vi } from "vitest";
import type { SeededParticipant } from "@epickem/engine";
import { parseConfigEtape, type ConfigEtape } from "../../etape/etape.config.js";
import { genererPlan } from "../../etape/lancement/generer.js";

/**
 * Une base de données simulée **à état**, pour tester le service de résultats.
 *
 * Elle part d'une vraie étape lancée (le plan que produit le moteur, comme le lancement l'écrit en
 * base) et répond aux requêtes du service en gardant ce qu'il écrit : une saisie modifie la base,
 * la suivante la retrouve. On peut ainsi jouer un arbre entier à travers le service, au lieu de
 * vérifier des appels isolés.
 */

interface Participant {
  id: string;
  matchId: string;
  slot: number;
  inscriptionId: string | null;
  score: number | null;
  placement: number | null;
}

interface Resultat {
  id: string;
  mancheId: string;
  matchId: string;
  participantId: string;
  version: number;
  placement: number | null;
  score: number | null;
  auteurId: string | null;
  raison: string | null;
}

interface Manche {
  id: string;
  matchId: string;
  numero: number;
  joueAt: Date | null;
  resultats: Resultat[];
  statistiques: {
    mancheId: string;
    definitionId: string;
    inscriptionId: string | null;
    joueurId: string | null;
    valeur: unknown;
  }[];
}

interface Match {
  id: string;
  etapeId: string;
  ordre: number;
  tour: number;
  groupe: number | null;
  bracket: string | null;
  bestOf: number;
  statut: string;
  commenceAt: Date | null;
  termineAt: Date | null;
}

export interface DefinitionSimulee {
  id: string;
  cle: string;
  libelle: string;
  type: "LISTE" | "ENTIER" | "BOOLEEN" | "JOUEUR";
  options: unknown;
  jeuId?: string;
}

export interface OptionsEtape {
  format: ConfigEtape["format"];
  participants: number;
  /** Configuration brute de l'étape, comme l'admin la donne. */
  config?: unknown;
  etapeStatut?: string;
  tournoiStatut?: string;
  definitions?: DefinitionSimulee[];
}

export function monterEtape(options: OptionsEtape) {
  const lue = parseConfigEtape(options.format, options.config ?? {});
  if (!lue.ok) throw new Error(JSON.stringify(lue.erreurs));

  const seedes: SeededParticipant[] = Array.from({ length: options.participants }, (_, i) => ({
    participantId: `i${i + 1}`,
    seed: i + 1,
  }));
  const generation = genererPlan(lue.valeur, seedes);
  if (!generation.ok) throw new Error(generation.erreur.message);

  const etape = {
    id: "e1",
    tournoiId: "t1",
    nom: "Playoffs",
    ordre: 1,
    format: options.format,
    config: lue.valeur.config,
    statut: options.etapeStatut ?? "LIVE",
  };
  const tournoi = { id: "t1", jeuId: "jeu1", statut: options.tournoiStatut ?? "LIVE" };

  const inscriptions = new Map(
    seedes.map(({ participantId, seed }) => [
      participantId,
      {
        id: participantId,
        seed,
        joueurId: `j-${participantId}`,
        joueur: { id: `j-${participantId}`, pseudo: participantId, nomAffiche: null },
      },
    ]),
  );

  const matchs = new Map<string, Match>();
  const participants = new Map<string, Participant>();
  const manches = new Map<string, Manche>();

  for (const planMatch of generation.valeur.plan.matchs) {
    const id = `m${planMatch.ordre}`;
    matchs.set(id, {
      id,
      etapeId: etape.id,
      ordre: planMatch.ordre,
      tour: planMatch.tour,
      groupe: planMatch.groupe,
      bracket: planMatch.bracket,
      bestOf: planMatch.bestOf,
      statut: planMatch.statut,
      commenceAt: null,
      termineAt: null,
    });
    planMatch.slots.forEach((inscriptionId, slot) => {
      const participantId = `${id}-s${slot}`;
      participants.set(participantId, {
        id: participantId,
        matchId: id,
        slot,
        inscriptionId,
        score: null,
        placement: null,
      });
    });
  }

  const definitions = options.definitions ?? [];
  let sequence = 0;

  const participantsDe = (matchId: string) =>
    [...participants.values()]
      .filter((participant) => participant.matchId === matchId)
      .sort((a, b) => a.slot - b.slot)
      .map((participant) => ({
        ...participant,
        inscription:
          participant.inscriptionId === null
            ? null
            : (inscriptions.get(participant.inscriptionId) ?? null),
      }));
  const manchesDe = (matchId: string) =>
    [...manches.values()]
      .filter((manche) => manche.matchId === matchId)
      .sort((a, b) => a.numero - b.numero);
  // La forme complète d'un match, avec toutes les jointures que le service peut demander.
  const complet = (match: Match) => ({
    ...match,
    etape,
    participants: participantsDe(match.id),
    manches: manchesDe(match.id).map((manche) => ({
      ...manche,
      statistiques: manche.statistiques.map((statistique) => ({
        ...statistique,
        definition: definitions.find((d) => d.id === statistique.definitionId),
      })),
    })),
  });

  const prisma = {
    $transaction: vi.fn((travail: (tx: unknown) => unknown) => travail(prisma)),
    $queryRaw: vi.fn().mockResolvedValue([{ id: "t1" }]),
    tournoi: { findUnique: vi.fn(() => Promise.resolve(tournoi)) },
    statistiqueDefinition: { findMany: vi.fn(() => Promise.resolve(definitions)) },
    match: {
      findUnique: vi.fn(({ where, select }: { where: { id: string }; select?: unknown }) => {
        const match = matchs.get(where.id);
        if (!match) return Promise.resolve(null);
        return Promise.resolve(select ? { etape: { tournoiId: etape.tournoiId } } : complet(match));
      }),
      findMany: vi.fn(({ where }: { where: { etapeId: string } }) =>
        Promise.resolve(
          [...matchs.values()]
            .filter((match) => match.etapeId === where.etapeId)
            .sort((a, b) => a.ordre - b.ordre)
            .map(complet),
        ),
      ),
      update: vi.fn(({ where, data }: { where: { id: string }; data: Partial<Match> }) => {
        Object.assign(matchs.get(where.id) ?? {}, data);
        return Promise.resolve({});
      }),
    },
    matchParticipant: {
      update: vi.fn(({ where, data }: { where: { id: string }; data: Partial<Participant> }) => {
        Object.assign(participants.get(where.id) ?? {}, data);
        return Promise.resolve({});
      }),
    },
    manche: {
      create: vi.fn(({ data }: { data: { matchId: string; numero: number; joueAt: Date } }) => {
        const id = `ma${(sequence += 1)}`;
        manches.set(id, { id, ...data, resultats: [], statistiques: [] });
        return Promise.resolve({ id });
      }),
    },
    mancheResultat: {
      createMany: vi.fn(({ data }: { data: Omit<Resultat, "id">[] }) => {
        for (const ligne of data) {
          manches.get(ligne.mancheId)?.resultats.push({ id: `r${(sequence += 1)}`, ...ligne });
        }
        return Promise.resolve({ count: data.length });
      }),
    },
    statistiqueValeur: {
      deleteMany: vi.fn(({ where }: { where: { mancheId: string } }) => {
        const manche = manches.get(where.mancheId);
        if (manche) manche.statistiques = [];
        return Promise.resolve({ count: 0 });
      }),
      createMany: vi.fn(({ data }: { data: Manche["statistiques"] }) => {
        for (const ligne of data) manches.get(ligne.mancheId)?.statistiques.push(ligne);
        return Promise.resolve({ count: data.length });
      }),
    },
  };

  // Ce que la base contient, pour les assertions.
  const lire = {
    match: (ordre: number) => matchs.get(`m${ordre}`),
    participants: (ordre: number) => participantsDe(`m${ordre}`),
    inscriptions: (ordre: number) => participantsDe(`m${ordre}`).map((p) => p.inscriptionId),
    manches: (ordre: number) => manchesDe(`m${ordre}`),
    nbMatchs: matchs.size,
  };

  return { prisma, lire, tournoi, etape };
}

export type EtapeSimulee = ReturnType<typeof monterEtape>;
