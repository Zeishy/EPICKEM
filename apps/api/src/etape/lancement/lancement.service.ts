import { randomBytes } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import { EtapeStatut, InscriptionStatut, TournoiStatut } from "@prisma/client";
import type { Etape, Prisma } from "@prisma/client";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import { PrismaService } from "../../common/prisma/index.js";
import { verifierCoherence } from "../etape.coherence.js";
import { parseConfigEtape } from "../etape.config.js";
import { genererPlan, semer } from "./generer.js";
import type { LancerEtapeInput } from "./lancement.schemas.js";
import type { Plan } from "./plan.js";

export interface EtapeLancee {
  etape: Etape;
  /** Participants confirmés qui jouent l'étape. */
  participants: number;
  /** Lignes `Match` créées. Les exempts d'une élimination n'en ont pas. */
  matchs: number;
}

/** Un tournoi dans ces statuts n'a plus d'étape à lancer. */
const STATUTS_TOURNOI_TERMINES: readonly TournoiStatut[] = [
  TournoiStatut.COMPLETED,
  TournoiStatut.ARCHIVED,
];

/** Écrire un arbre de 128 participants fait plus de 500 requêtes : le délai de 5 s par défaut ne suffit pas. */
const DELAI_TRANSACTION_MS = 60_000;

@Injectable()
export class LancementService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lance la première étape d'un tournoi : sème les participants confirmés, génère l'arbre, les
   * poules, la ronde ou les lobbies avec le moteur, et écrit les matchs.
   *
   * Tout se passe dans une transaction qui verrouille le tournoi : une inscription ou un
   * désistement simultané attend la fin du lancement, et trouve alors un tournoi lancé qui les
   * refuse. Les participants sont ceux qui sont confirmés à cet instant, pas ceux que l'admin
   * avait sous les yeux.
   *
   * Seule la première étape se lance ici. Les suivantes se génèrent à partir des qualifiés de la
   * précédente, ce qui demande les résultats de celle-ci.
   */
  async lancer(tournoiId: string, etapeId: string, input: LancerEtapeInput): Promise<EtapeLancee> {
    try {
      return await this.prisma.$transaction(
        (tx) => this.lancerDansTransaction(tx, tournoiId, etapeId, input),
        {
          timeout: DELAI_TRANSACTION_MS,
        },
      );
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("L'étape vient de changer : rechargez et recommencez");
      }
      throw error;
    }
  }

  private async lancerDansTransaction(
    tx: Prisma.TransactionClient,
    tournoiId: string,
    etapeId: string,
    input: LancerEtapeInput,
  ): Promise<EtapeLancee> {
    // Même verrou que pour les inscriptions : voir `verrouillerTournoi` dans le module des inscriptions.
    const verrou = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "tournois" WHERE "id" = ${tournoiId} FOR UPDATE
    `;
    const tournoi =
      verrou.length > 0 ? await tx.tournoi.findUnique({ where: { id: tournoiId } }) : null;
    if (!tournoi) {
      throw new NotFoundException(`Le tournoi avec l'ID "${tournoiId}" n'existe pas`);
    }
    if (STATUTS_TOURNOI_TERMINES.includes(tournoi.statut)) {
      throw new ConflictException("Le tournoi est terminé : plus aucune étape ne se lance");
    }

    const etapes = await tx.etape.findMany({ where: { tournoiId }, orderBy: { ordre: "asc" } });
    const etape = etapes.find((e) => e.id === etapeId);
    if (!etape) {
      throw new NotFoundException(`L'étape "${etapeId}" n'existe pas dans ce tournoi`);
    }
    if (etape.statut !== EtapeStatut.UPCOMING) {
      throw new ConflictException(`L'étape « ${etape.nom} » est déjà lancée`);
    }
    if (etape.ordre !== 1) {
      throw new ConflictException(
        "Seule la première étape se lance : les suivantes se génèrent à partir des qualifiés de la précédente, une fois celle-ci terminée",
      );
    }

    // --- Les participants -------------------------------------------------------------------
    const demandes = await tx.inscription.count({
      where: { tournoiId, statut: InscriptionStatut.PENDING },
    });
    if (demandes > 0) {
      throw new ConflictException(
        `${demandes} demande(s) d'inscription attendent une décision : acceptez-les ou refusez-les avant de lancer`,
      );
    }
    const confirmes = await tx.inscription.findMany({
      where: { tournoiId, statut: InscriptionStatut.CONFIRMED },
      orderBy: [{ inscritAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    const ids = confirmes.map((inscription) => inscription.id);

    // --- La cohérence, avec le vrai nombre de participants ----------------------------------
    const problemes = verifierCoherence(
      etapes.map((e) => ({ ordre: e.ordre, nom: e.nom, format: e.format, config: e.config })),
      { participants: ids.length },
    ).filter((probleme) => probleme.gravite !== "AVERTISSEMENT");
    if (problemes.length > 0) {
      throw new ConflictException({
        message: "Le tournoi n'est pas prêt à être lancé",
        error: "Conflict",
        errors: problemes.map((probleme) => ({
          field: probleme.etape === null ? "etapes" : `etapes[${probleme.etape}]`,
          message: probleme.message,
          code: probleme.code,
        })),
      });
    }

    const lue = parseConfigEtape(etape.format, etape.config);
    if (!lue.ok) {
      throw new InternalServerErrorException("La configuration de l'étape est illisible");
    }

    // --- Seeding et génération --------------------------------------------------------------
    const seeding = semer(ids, lue.valeur.config, input, () => randomBytes(8).toString("hex"));
    if (!seeding.ok) {
      throw new BadRequestException({
        message: "Validation failed",
        error: "BadRequest",
        errors: [{ field: "seeding", message: seeding.erreur.message, code: seeding.erreur.code }],
      });
    }

    const generation = genererPlan(lue.valeur, seeding.valeur.participants);
    if (!generation.ok) {
      throw new ConflictException(generation.erreur.message);
    }

    // --- Écriture ---------------------------------------------------------------------------
    for (const participant of seeding.valeur.participants) {
      await tx.inscription.update({
        where: { id: participant.participantId },
        data: { seed: participant.seed },
      });
    }

    await this.ecrirePlan(tx, etape.id, generation.valeur.plan);

    // La configuration est complétée de ce que le lancement a fixé : la graine du tirage (pour le
    // rejouer) et le nombre de rondes d'une ronde suisse (pour que les rondes suivantes et le
    // classement partent du même total).
    const config = {
      ...lue.valeur.config,
      ...generation.valeur.complements,
      ...(seeding.valeur.graine !== undefined && {
        seeding: { type: "RANDOM", graine: seeding.valeur.graine },
      }),
    };
    const mise = await tx.etape.update({
      where: { id: etape.id },
      data: { statut: EtapeStatut.LIVE, config: config },
    });
    await tx.tournoi.update({
      where: { id: tournoiId },
      data: { statut: TournoiStatut.LIVE },
    });

    return {
      etape: mise,
      participants: ids.length,
      matchs: generation.valeur.plan.matchs.length,
    };
  }

  /**
   * Écrit les matchs en deux temps : d'abord toutes les lignes, avec leurs participants, puis les
   * liens de chacun vers le match suivant, qui ont besoin que la cible existe.
   */
  private async ecrirePlan(
    tx: Prisma.TransactionClient,
    etapeId: string,
    plan: Plan,
  ): Promise<void> {
    const ids = new Map<string, string>();

    for (const match of plan.matchs) {
      const cree = await tx.match.create({
        data: {
          etapeId,
          ordre: match.ordre,
          tour: match.tour,
          groupe: match.groupe,
          bracket: match.bracket,
          bestOf: match.bestOf,
          statut: match.statut,
          participants: {
            create: match.slots.map((inscriptionId, slot) => ({ slot, inscriptionId })),
          },
        },
        select: { id: true },
      });
      ids.set(match.cle, cree.id);
    }

    const idDe = (cle: string): string => {
      const id = ids.get(cle);
      if (id === undefined) throw new Error(`Match inconnu dans le plan : ${cle}`);
      return id;
    };

    for (const match of plan.matchs) {
      if (!match.vainqueur && !match.perdant) continue;
      await tx.match.update({
        where: { id: idDe(match.cle) },
        data: {
          ...(match.vainqueur && {
            matchSuivantVainqueurId: idDe(match.vainqueur.cle),
            slotSuivantVainqueur: match.vainqueur.slot,
          }),
          ...(match.perdant && {
            matchSuivantPerdantId: idDe(match.perdant.cle),
            slotSuivantPerdant: match.perdant.slot,
          }),
        },
      });
    }
  }
}
