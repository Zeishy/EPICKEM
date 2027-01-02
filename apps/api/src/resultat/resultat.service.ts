import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { EtapeStatut, MatchStatut, TournoiStatut } from "@prisma/client";
import type { Prisma } from "@prisma/client";
import type { SeededParticipant } from "@epickem/engine";
import { PrismaService } from "../common/prisma/index.js";
import { DomainEventBusService } from "../common/events/index.js";
import { TournoiService } from "../tournoi/tournoi.service.js";
import type { AuthUser } from "../auth/auth.types.js";
import { parseConfigEtape, type ConfigEtape } from "../etape/etape.config.js";
import { genererStructure } from "../etape/lancement/generer.js";
import { calculerEtatArbre, estArbre, type MatchTermine } from "./etat-arbre.js";
import {
  evaluerMatch,
  normaliserManche,
  premiereMancheEnTrop,
  type ErreurManche,
  type MancheJouee,
} from "./manche.js";
import type { SaisirMancheInput } from "./resultat.schemas.js";
import { validerStatistiques, type DefinitionStatistique } from "./statistiques.js";

/** Une manche saisie, et où en est le match qu'elle fait avancer. */
export interface MancheSaisie {
  matchId: string;
  numero: number;
  /** Version de la manche : 1 à la saisie, puis une de plus à chaque correction. */
  version: number;
  correction: boolean;
  match: {
    statut: MatchStatut;
    /** Manches gagnées par chaque participant du match, par identifiant de `MatchParticipant`. */
    victoires: Record<string, number>;
    termine: boolean;
    /** Identifiant de `MatchParticipant` du vainqueur d'un duel terminé. */
    vainqueurId: string | null;
    nul: boolean;
  };
  /** Les places de l'arbre qui viennent d'être remplies ou changées : le match suivant, son slot, qui y arrive. */
  avance: { ordre: number; slot: number; inscriptionId: string | null }[];
}

/** Les formats dont l'étape est un arbre : saisir un résultat y fait avancer des participants. */
const FORMATS_ELIMINATION = ["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION"];

export interface MatchDetail {
  id: string;
  etapeId: string;
  ordre: number;
  tour: number;
  groupe: number | null;
  bracket: string | null;
  bestOf: number;
  statut: MatchStatut;
  commenceAt: Date | null;
  termineAt: Date | null;
  participants: {
    id: string;
    slot: number;
    inscriptionId: string | null;
    score: number | null;
    placement: number | null;
    joueur: { id: string; pseudo: string; nomAffiche: string | null } | null;
  }[];
  manches: {
    numero: number;
    version: number;
    resultats: {
      participantId: string;
      placement: number | null;
      score: number | null;
    }[];
    statistiques: {
      cle: string;
      libelle: string;
      participantId: string | null;
      valeur: unknown;
    }[];
  }[];
}

/** Écrire un arbre entier est rare, mais la transaction fait plusieurs dizaines de requêtes. */
const DELAI_TRANSACTION_MS = 30_000;

/** Les places d'une manche : pour chaque participant, la place de la version la plus récente. */
function placesRecentes(
  resultats: readonly { participantId: string; version: number; placement: number | null }[],
): Record<string, number> {
  const recents = new Map<string, { version: number; placement: number }>();
  for (const resultat of resultats) {
    if (resultat.placement === null) continue;
    const courant = recents.get(resultat.participantId);
    if (!courant || resultat.version > courant.version) {
      recents.set(resultat.participantId, {
        version: resultat.version,
        placement: resultat.placement,
      });
    }
  }
  return Object.fromEntries([...recents].map(([id, { placement }]) => [id, placement]));
}

@Injectable()
export class ResultatService {
  private readonly logger = new Logger(ResultatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tournoiService: TournoiService,
    private readonly bus: DomainEventBusService,
  ) {}

  /**
   * Saisit, ou corrige, une manche d'un match, et fait avancer l'étape.
   *
   * Tout est dans une transaction qui verrouille le tournoi, conformément à l'ADR-003 : le résultat,
   * son historique, le cache du match et, pour un arbre, la place des participants dans les matchs
   * suivants s'écrivent ensemble, ou pas du tout. L'événement `MatchResultRecorded` part une fois
   * la transaction terminée, pour ce qui n'a pas à être cohérent avec elle (points des pronostics,
   * classements des spectateurs, temps réel).
   *
   * Une manche qui existe déjà est une **correction** : elle exige une raison, et ajoute une
   * version sans effacer les précédentes. Une correction qui changerait le vainqueur d'un match
   * dont la suite est déjà jouée est refusée, avec les matchs concernés : les réinitialiser est une
   * décision de l'administrateur, que le recalcul en cascade (#64) prendra en charge.
   */
  async saisirManche(
    matchId: string,
    numero: number,
    input: SaisirMancheInput,
    auteur: AuthUser,
  ): Promise<MancheSaisie> {
    const { saisie, tournoiId } = await this.prisma.$transaction(
      (tx) => this.saisirDansTransaction(tx, matchId, numero, input, auteur),
      { timeout: DELAI_TRANSACTION_MS },
    );

    // Le résultat est enregistré : un abonné qui échoue ne doit pas faire croire à l'admin que la
    // saisie a échoué. Le bus isole déjà les abonnés ; ce filet couvre l'émission elle-même.
    try {
      this.bus.emitMatchResultRecorded({
        matchId,
        tournamentId: tournoiId,
        authorUserId: auteur.id,
        isCorrection: saisie.correction,
        ...(input.raison !== undefined && { correctionReason: input.raison }),
        source: "manual",
      });
    } catch (error) {
      this.logger.error(
        { matchId, tournoiId, error: error instanceof Error ? error.message : String(error) },
        "Le résultat est enregistré, mais l'événement n'a pas pu être émis",
      );
    }
    return saisie;
  }

  /** Un match avec ses participants et ses manches, dans leur dernière version. Même visibilité que le tournoi. */
  async getMatch(matchId: string, utilisateur?: AuthUser): Promise<MatchDetail> {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        etape: { select: { tournoiId: true } },
        participants: {
          orderBy: { slot: "asc" },
          include: {
            inscription: {
              select: {
                joueur: { select: { id: true, pseudo: true, nomAffiche: true } },
              },
            },
          },
        },
        manches: {
          orderBy: { numero: "asc" },
          include: {
            resultats: true,
            statistiques: { include: { definition: { select: { cle: true, libelle: true } } } },
          },
        },
      },
    });
    if (!match) {
      throw new NotFoundException(`Le match "${matchId}" n'existe pas`);
    }
    const tournoi = await this.tournoiService.getTournoiById(match.etape.tournoiId, utilisateur);
    if (!tournoi) {
      throw new NotFoundException(`Le match "${matchId}" n'existe pas`);
    }

    return {
      id: match.id,
      etapeId: match.etapeId,
      ordre: match.ordre,
      tour: match.tour,
      groupe: match.groupe,
      bracket: match.bracket,
      bestOf: match.bestOf,
      statut: match.statut,
      commenceAt: match.commenceAt,
      termineAt: match.termineAt,
      participants: match.participants.map((participant) => ({
        id: participant.id,
        slot: participant.slot,
        inscriptionId: participant.inscriptionId,
        score: participant.score,
        placement: participant.placement,
        joueur: participant.inscription?.joueur ?? null,
      })),
      manches: match.manches.map((manche) => {
        const places = placesRecentes(manche.resultats);
        const version = Math.max(1, ...manche.resultats.map((resultat) => resultat.version));
        return {
          numero: manche.numero,
          version,
          resultats: Object.keys(places).map((participantId) => {
            const recent = manche.resultats
              .filter((r) => r.participantId === participantId && r.version === version)
              .at(0);
            return {
              participantId,
              placement: places[participantId] ?? null,
              score: recent?.score ?? null,
            };
          }),
          statistiques: manche.statistiques.map((valeur) => ({
            cle: valeur.definition.cle,
            libelle: valeur.definition.libelle,
            participantId:
              match.participants.find((p) => p.inscriptionId === valeur.inscriptionId)?.id ?? null,
            valeur: valeur.valeur,
          })),
        };
      }),
    };
  }

  // -------------------------------------------------------------------------------------

  private async saisirDansTransaction(
    tx: Prisma.TransactionClient,
    matchId: string,
    numero: number,
    input: SaisirMancheInput,
    auteur: AuthUser,
  ): Promise<{ saisie: MancheSaisie; tournoiId: string }> {
    // --- Verrou, puis lecture -----------------------------------------------------------
    // Le tournoi se verrouille avant de lire le match : une saisie simultanée sur un autre match
    // du même arbre attend, et voit ensuite l'arbre tel que celle-ci l'a laissé.
    const apercu = await tx.match.findUnique({
      where: { id: matchId },
      select: { etape: { select: { tournoiId: true } } },
    });
    if (!apercu) {
      throw new NotFoundException(`Le match "${matchId}" n'existe pas`);
    }
    const tournoiId = apercu.etape.tournoiId;
    await tx.$queryRaw`SELECT "id" FROM "tournois" WHERE "id" = ${tournoiId} FOR UPDATE`;

    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        etape: true,
        participants: {
          orderBy: { slot: "asc" },
          include: { inscription: { select: { id: true, joueurId: true } } },
        },
        manches: { orderBy: { numero: "asc" }, include: { resultats: true } },
      },
    });
    const tournoi = await tx.tournoi.findUnique({ where: { id: tournoiId } });
    if (!match || !tournoi) {
      throw new NotFoundException(`Le match "${matchId}" n'existe pas`);
    }

    // --- Ce qu'on peut saisir -----------------------------------------------------------
    if (tournoi.statut === TournoiStatut.COMPLETED || tournoi.statut === TournoiStatut.ARCHIVED) {
      throw new ConflictException("Le tournoi est terminé : les résultats ne se saisissent plus");
    }
    if (match.etape.statut !== EtapeStatut.LIVE) {
      throw new ConflictException(
        `L'étape « ${match.etape.nom} » n'est pas en cours : lancez-la avant de saisir des résultats`,
      );
    }
    if (match.participants.length < 2) {
      throw new ConflictException("Ce match est un exempt : il n'y a rien à jouer");
    }
    if (match.participants.some((participant) => participant.inscriptionId === null)) {
      throw new ConflictException(
        "Ce match n'a pas encore tous ses participants : ils viennent de matchs qui ne sont pas terminés",
      );
    }
    const lue = parseConfigEtape(match.etape.format, match.etape.config);
    if (!lue.ok) {
      throw new InternalServerErrorException("La configuration de l'étape est illisible");
    }

    const participants = match.participants.map((participant) => participant.id);
    const eliminatoire = FORMATS_ELIMINATION.includes(match.etape.format);

    // --- La saisie ----------------------------------------------------------------------
    const normalisee = normaliserManche(participants, input.resultats, {
      interdireNul: eliminatoire,
    });
    if (!normalisee.ok) throw this.refus(normalisee.erreur);

    const definitions = await tx.statistiqueDefinition.findMany({
      where: { jeuId: tournoi.jeuId },
    });
    const statistiques = validerStatistiques(
      definitions.map((definition): DefinitionStatistique => ({
        id: definition.id,
        cle: definition.cle,
        libelle: definition.libelle,
        type: definition.type,
        options: definition.options,
      })),
      input.statistiques,
      {
        participants,
        joueurs: new Set(
          match.participants.flatMap((participant) =>
            participant.inscription?.joueurId ? [participant.inscription.joueurId] : [],
          ),
        ),
      },
    );
    if (!statistiques.ok) throw this.refus(statistiques.erreur);

    // --- Numéro de la manche, et correction ----------------------------------------------
    const existante = match.manches.find((manche) => manche.numero === numero);
    const correction = existante !== undefined;
    if (numero > match.bestOf) {
      throw new BadRequestException(
        `La manche ${numero} dépasse le format du match (BO${match.bestOf}, ${match.bestOf} manche(s) au plus)`,
      );
    }
    if (!correction && numero !== match.manches.length + 1) {
      throw new ConflictException(
        `La prochaine manche à saisir est la n°${match.manches.length + 1}, pas la n°${numero}`,
      );
    }
    if (correction && input.raison === undefined) {
      throw new BadRequestException({
        message: "Validation failed",
        error: "BadRequest",
        errors: [
          {
            field: "raison",
            code: "RAISON_REQUISE",
            message: "Corriger une manche demande une raison : litige, erreur de saisie…",
          },
        ],
      });
    }

    // --- Où en est le match avec cette manche --------------------------------------------
    const proposees: MancheJouee[] = match.manches.map((manche) => ({
      numero: manche.numero,
      places:
        manche.numero === numero
          ? Object.fromEntries(normalisee.valeur.map((r) => [r.participantId, r.placement]))
          : placesRecentes(manche.resultats),
    }));
    if (!correction) {
      proposees.push({
        numero,
        places: Object.fromEntries(normalisee.valeur.map((r) => [r.participantId, r.placement])),
      });
    }

    const enTrop = premiereMancheEnTrop(participants, match.bestOf, proposees);
    if (enTrop !== null) {
      throw new ConflictException(
        correction
          ? `Avec cette correction, le match est décidé avant la manche ${enTrop} : elle n'aurait pas dû être jouée. Corrigez-la ou supprimez-la d'abord`
          : `Le match est déjà décidé : la manche ${numero} n'a pas lieu d'être`,
      );
    }
    const evaluation = evaluerMatch(participants, match.bestOf, proposees);

    // --- L'état de l'arbre, par le moteur ------------------------------------------------
    const avance = await this.avancerArbre(tx, {
      etapeId: match.etapeId,
      format: match.etape.format,
      config: lue.valeur,
      matchId,
      evaluationCourante: evaluation,
    });

    // --- Écriture -----------------------------------------------------------------------
    const manche =
      existante ??
      (await tx.manche.create({
        data: { matchId, numero, joueAt: new Date() },
        select: { id: true },
      }));
    const version = existante
      ? Math.max(...existante.resultats.map((resultat) => resultat.version)) + 1
      : 1;

    await tx.mancheResultat.createMany({
      data: normalisee.valeur.map((resultat) => ({
        mancheId: manche.id,
        matchId,
        participantId: resultat.participantId,
        version,
        placement: resultat.placement,
        score: resultat.score,
        auteurId: auteur.id,
        raison: input.raison ?? null,
      })),
    });

    // Les statistiques n'ont pas de version : une correction remplace celles de la manche.
    await tx.statistiqueValeur.deleteMany({ where: { mancheId: manche.id } });
    if (statistiques.valeur.length > 0) {
      await tx.statistiqueValeur.createMany({
        data: statistiques.valeur.map((statistique) => {
          const participant = match.participants.find((p) => p.id === statistique.participantId);
          return {
            mancheId: manche.id,
            definitionId: statistique.definitionId,
            inscriptionId: participant?.inscriptionId ?? null,
            joueurId: participant?.inscription?.joueurId ?? null,
            valeur: statistique.valeur,
          };
        }),
      });
    }

    // Le cache du match : manches gagnées, place finale (un duel terminé), statut.
    for (const participant of match.participants) {
      const place =
        !evaluation.termine || participants.length !== 2
          ? null
          : evaluation.nul
            ? 1
            : evaluation.vainqueur === participant.id
              ? 1
              : 2;
      await tx.matchParticipant.update({
        where: { id: participant.id },
        data: { score: evaluation.victoires[participant.id] ?? 0, placement: place },
      });
    }
    const maintenant = new Date();
    const statut = evaluation.termine ? MatchStatut.COMPLETED : MatchStatut.LIVE;
    await tx.match.update({
      where: { id: matchId },
      data: {
        statut,
        commenceAt: match.commenceAt ?? maintenant,
        termineAt: evaluation.termine ? maintenant : null,
      },
    });

    return {
      tournoiId,
      saisie: {
        matchId,
        numero,
        version,
        correction,
        match: {
          statut,
          victoires: evaluation.victoires,
          termine: evaluation.termine,
          vainqueurId: evaluation.vainqueur,
          nul: evaluation.nul,
        },
        avance,
      },
    };
  }

  /**
   * Pour un arbre à élimination : demande au moteur l'état de toute l'étape avec cette manche, et
   * range dans les matchs suivants les participants qu'il désigne.
   *
   * Si le moteur refuse l'état (un résultat qui suit ne correspond plus à ses participants), la
   * saisie est refusée : c'est une correction qui change un vainqueur dont la suite est jouée.
   */
  private async avancerArbre(
    tx: Prisma.TransactionClient,
    contexte: {
      etapeId: string;
      format: string;
      config: ConfigEtape;
      matchId: string;
      evaluationCourante: ReturnType<typeof evaluerMatch>;
    },
  ): Promise<MancheSaisie["avance"]> {
    if (!FORMATS_ELIMINATION.includes(contexte.format)) return [];

    const matchs = await tx.match.findMany({
      where: { etapeId: contexte.etapeId },
      orderBy: { ordre: "asc" },
      include: {
        participants: {
          orderBy: { slot: "asc" },
          include: { inscription: { select: { id: true, seed: true } } },
        },
        manches: { include: { resultats: true } },
      },
    });

    // Les participants de l'étape, avec leur seed : l'arbre du moteur se regénère à l'identique.
    const seeds = new Map<string, number>();
    for (const match of matchs) {
      for (const participant of match.participants) {
        const inscription = participant.inscription;
        if (inscription?.seed != null) seeds.set(inscription.id, inscription.seed);
      }
    }
    const seedes: SeededParticipant[] = [...seeds].map(([participantId, seed]) => ({
      participantId,
      seed,
    }));
    const structure = genererStructure(contexte.config, seedes);
    if (!structure.ok || !estArbre(structure.valeur)) {
      throw new InternalServerErrorException(
        "L'arbre de l'étape n'a pas pu être reconstruit à partir des seeds enregistrés",
      );
    }

    // Les matchs terminés, avec celui-ci tel qu'il serait après la saisie.
    const termines: MatchTermine[] = [];
    for (const match of matchs) {
      const ids = match.participants.map((participant) => participant.id);
      const evaluation =
        match.id === contexte.matchId
          ? contexte.evaluationCourante
          : evaluerMatch(
              ids,
              match.bestOf,
              match.manches.map((manche) => ({
                numero: manche.numero,
                places: placesRecentes(manche.resultats),
              })),
            );
      if (!evaluation.termine || evaluation.vainqueur === null) continue;

      const inscriptions = new Map(
        match.participants.map((participant) => [participant.id, participant.inscriptionId ?? ""]),
      );
      termines.push({
        ordre: match.ordre,
        victoires: Object.fromEntries(
          Object.entries(evaluation.victoires).map(([participantId, victoires]) => [
            inscriptions.get(participantId) ?? participantId,
            victoires,
          ]),
        ),
      });
    }

    const etat = calculerEtatArbre(structure.valeur, termines);
    if (!etat.ok) {
      throw new ConflictException({
        message:
          "Cette saisie contredit des résultats déjà enregistrés : un résultat en amont changerait le vainqueur d'un match dont la suite est jouée",
        error: "Conflict",
        errors: [
          {
            field: etat.erreur.ordre === undefined ? "match" : `match.${etat.erreur.ordre}`,
            code: etat.erreur.code,
            message: etat.erreur.message,
          },
        ],
      });
    }

    // Le moteur dit qui joue chaque match : on range ce qui a changé.
    const avance: MancheSaisie["avance"] = [];
    for (const match of matchs) {
      const etatMatch = etat.valeur.matchs.get(match.ordre);
      if (!etatMatch) continue;
      for (const participant of match.participants) {
        const souhaite = etatMatch.participants[participant.slot] ?? null;
        if (souhaite === participant.inscriptionId) continue;
        await tx.matchParticipant.update({
          where: { id: participant.id },
          data: { inscriptionId: souhaite },
        });
        avance.push({ ordre: match.ordre, slot: participant.slot, inscriptionId: souhaite });
      }
    }
    return avance;
  }

  /** Une erreur de validation de la saisie, dans la forme que les autres routes renvoient. */
  private refus(erreur: ErreurManche): BadRequestException {
    return new BadRequestException({
      message: "Validation failed",
      error: "BadRequest",
      errors: [{ field: erreur.field ?? "resultats", code: erreur.code, message: erreur.message }],
    });
  }
}
