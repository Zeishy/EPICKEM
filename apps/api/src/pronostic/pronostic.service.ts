import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  MatchStatut,
  ModePronostic,
  PronosticStatut,
  TournoiFormat,
  TournoiVisibilite,
} from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import { PrismaService } from "../common/prisma/index.js";
import type { AuthUser } from "../auth/auth.types.js";
import {
  accepteLesPronostics,
  matchOuvert,
  verifierPrediction,
  type Prediction,
} from "./prediction.js";
import type {
  CreatePronosticInput,
  PronosticListQuery,
  UpdatePronosticInput,
} from "./pronostic.schemas.js";

/** Toutes les routes renvoient la même forme : le pronostic et ce qu'il prédit, slot par slot. */
const AVEC_PREDICTION = {
  participants: {
    select: { slot: true, inscriptionId: true, score: true, placement: true },
    orderBy: { slot: "asc" },
  },
} satisfies Prisma.PronosticInclude;

export type PronosticAvecPrediction = Prisma.PronosticGetPayload<{
  include: typeof AVEC_PREDICTION;
}>;

const MATCH_ET_CONTEXTE = {
  participants: { orderBy: { slot: "asc" } },
  etape: { include: { tournoi: true } },
} satisfies Prisma.MatchInclude;

type MatchAvecContexte = Prisma.MatchGetPayload<{ include: typeof MATCH_ET_CONTEXTE }>;

/** Un participant dont l'inscription est connue. */
interface Adversaire {
  id: string;
  slot: number;
  inscriptionId: string;
}

/** Un match interrompu : ses pronostics s'annulent, même verrouillés. */
const STATUTS_MATCH_INTERROMPU: MatchStatut[] = [
  MatchStatut.FORFEIT,
  MatchStatut.DISQUALIFIED,
  MatchStatut.CANCELED,
];

const estAdmin = (utilisateur?: AuthUser): boolean => utilisateur?.role === "ADMIN";

@Injectable()
export class PronosticService {
  constructor(private readonly prisma: PrismaService) {}

  // -------------------------------------------------------------------------------------
  // Écriture par le pronostiqueur
  // -------------------------------------------------------------------------------------

  /** Crée le pronostic de l'utilisateur connecté : jamais celui d'un autre. */
  async createPronostic(
    input: CreatePronosticInput,
    utilisateur: AuthUser,
  ): Promise<PronosticAvecPrediction> {
    const match = await this.chargerMatchVisible(input.matchId, utilisateur);
    this.exigerOuvert(match);
    const adversaires = this.exigerAdversaires(match);
    const prediction: Prediction = {
      gagnantId: input.gagnantPredictionId,
      score: input.score ?? null,
    };
    this.exigerPredictionPossible(prediction, match, adversaires);

    try {
      return await this.prisma.pronostic.create({
        data: {
          utilisateurId: utilisateur.id,
          matchId: match.id,
          participants: { create: this.lignes(prediction, adversaires) },
        },
        include: AVEC_PREDICTION,
      });
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError) {
        // La contrainte d'unicité tranche, y compris entre deux envois simultanés.
        if (error.code === "P2002") {
          throw new ConflictException("Vous avez déjà un pronostic sur ce match");
        }
        if (error.code === "P2003") {
          throw new NotFoundException("Le compte ou le match n'existe plus");
        }
      }
      throw error;
    }
  }

  async updatePronostic(
    id: string,
    input: UpdatePronosticInput,
    utilisateur: AuthUser,
  ): Promise<PronosticAvecPrediction> {
    const pronostic = await this.prisma.pronostic.findUnique({
      where: { id },
      include: { ...AVEC_PREDICTION, match: { include: MATCH_ET_CONTEXTE } },
    });
    if (!pronostic) throw this.introuvable(id);
    if (pronostic.utilisateurId !== utilisateur.id && !estAdmin(utilisateur)) {
      throw new ForbiddenException("Ce pronostic appartient à un autre utilisateur");
    }
    if (pronostic.statut !== PronosticStatut.SUBMITTED) {
      throw new ConflictException("Seul un pronostic soumis peut être modifié");
    }

    const { match } = pronostic;
    this.exigerOuvert(match);
    const adversaires = this.exigerAdversaires(match);

    const actuelle = this.predictionActuelle(pronostic.participants, adversaires);
    const gagnantId =
      input.gagnantPredictionId !== undefined ? input.gagnantPredictionId : actuelle?.gagnantId;
    if (gagnantId === undefined) {
      throw this.invalide(
        "gagnantPredictionId",
        "Les participants du match ont changé : choisissez de nouveau un vainqueur",
      );
    }
    const prediction: Prediction = {
      gagnantId,
      score: input.score !== undefined ? input.score : (actuelle?.score ?? null),
    };
    this.exigerPredictionPossible(prediction, match, adversaires);

    return this.prisma.$transaction(async (tx) => {
      // Le statut et la fenêtre sont revérifiés dans l'écriture elle-même : un verrouillage ou un
      // début de match arrivé depuis la lecture ci-dessus l'emporte.
      const { count } = await tx.pronostic.updateMany({
        where: { id, statut: PronosticStatut.SUBMITTED, match: matchOuvert(new Date()) },
        data: { updatedAt: new Date() },
      });
      if (count === 0) {
        throw new ConflictException("Le pronostic vient d'être verrouillé");
      }
      // Remplacées ensemble, et non une à une : un seul rang 1 est autorisé par pronostic.
      await tx.pronosticParticipant.deleteMany({ where: { pronosticId: id } });
      return tx.pronostic.update({
        where: { id },
        data: { participants: { create: this.lignes(prediction, adversaires) } },
        include: AVEC_PREDICTION,
      });
    });
  }

  // -------------------------------------------------------------------------------------
  // Lecture
  // -------------------------------------------------------------------------------------

  /** `null` si le pronostic n'existe pas, ou si l'appelant n'a pas encore le droit de le voir. */
  async getPronostic(id: string, utilisateur?: AuthUser): Promise<PronosticAvecPrediction | null> {
    return this.prisma.pronostic.findFirst({
      where: { AND: [{ id }, this.visiblesPar(utilisateur)] },
      include: AVEC_PREDICTION,
    });
  }

  async listPronostics(
    query: PronosticListQuery,
    utilisateur?: AuthUser,
  ): Promise<PronosticAvecPrediction[]> {
    return this.lister({}, query, utilisateur);
  }

  async listPronosticsForMatch(
    matchId: string,
    query: PronosticListQuery,
    utilisateur?: AuthUser,
  ): Promise<PronosticAvecPrediction[]> {
    await this.chargerMatchVisible(matchId, utilisateur);
    return this.lister({ matchId }, query, utilisateur);
  }

  async listPronosticsForUtilisateur(
    utilisateurId: string,
    query: PronosticListQuery,
    utilisateur?: AuthUser,
  ): Promise<PronosticAvecPrediction[]> {
    const existe = await this.prisma.utilisateur.findUnique({
      where: { id: utilisateurId },
      select: { id: true },
    });
    if (!existe) {
      throw new NotFoundException(`L'utilisateur avec l'ID "${utilisateurId}" n'existe pas`);
    }
    return this.lister({ utilisateurId }, query, utilisateur);
  }

  // -------------------------------------------------------------------------------------
  // Administration
  // -------------------------------------------------------------------------------------

  async lockPronostic(id: string): Promise<PronosticAvecPrediction> {
    return this.changerStatut(
      id,
      PronosticStatut.LOCKED,
      { statut: PronosticStatut.SUBMITTED },
      "Seul un pronostic soumis peut être verrouillé",
    );
  }

  async cancelPronostic(id: string): Promise<PronosticAvecPrediction> {
    return this.changerStatut(
      id,
      PronosticStatut.CANCELED,
      {
        OR: [
          { statut: PronosticStatut.SUBMITTED },
          {
            statut: PronosticStatut.LOCKED,
            match: { statut: { in: STATUTS_MATCH_INTERROMPU } },
          },
        ],
      },
      "Un pronostic évalué ou déjà annulé ne s'annule pas, et un pronostic verrouillé seulement si le match est annulé, forfait ou disqualifié",
    );
  }

  async deletePronostic(id: string): Promise<void> {
    const { count } = await this.prisma.pronostic.deleteMany({
      where: { id, statut: { in: [PronosticStatut.SUBMITTED, PronosticStatut.CANCELED] } },
    });
    if (count === 0) {
      await this.exigerExistant(id);
      throw new ConflictException("Un pronostic verrouillé ou évalué ne peut pas être supprimé");
    }
  }

  // -------------------------------------------------------------------------------------
  // Aides
  // -------------------------------------------------------------------------------------

  private async lister(
    where: Prisma.PronosticWhereInput,
    query: PronosticListQuery,
    utilisateur?: AuthUser,
  ): Promise<PronosticAvecPrediction[]> {
    return this.prisma.pronostic.findMany({
      where: { AND: [where, this.visiblesPar(utilisateur)] },
      include: AVEC_PREDICTION,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: query.skip,
      take: query.take,
    });
  }

  /**
   * Chacun voit ses pronostics. Ceux des autres n'apparaissent qu'une fois le match fermé aux
   * pronostics, sinon il suffirait de les recopier, et jamais pour un tournoi sur invitation.
   * L'admin voit tout.
   */
  private visiblesPar(utilisateur?: AuthUser): Prisma.PronosticWhereInput {
    if (estAdmin(utilisateur)) return {};
    return {
      OR: [
        ...(utilisateur ? [{ utilisateurId: utilisateur.id }] : []),
        {
          match: {
            NOT: matchOuvert(new Date()),
            etape: { tournoi: { visibilite: TournoiVisibilite.PUBLIQUE } },
          },
        },
      ],
    };
  }

  /** Un match d'un tournoi sur invitation n'existe pas pour un non-admin, comme le tournoi. */
  private async chargerMatchVisible(
    id: string,
    utilisateur?: AuthUser,
  ): Promise<MatchAvecContexte> {
    const match = await this.prisma.match.findUnique({ where: { id }, include: MATCH_ET_CONTEXTE });
    if (
      !match ||
      (match.etape.tournoi.visibilite === TournoiVisibilite.INVITATION && !estAdmin(utilisateur))
    ) {
      throw new NotFoundException(`Le match avec l'ID "${id}" n'existe pas`);
    }
    return match;
  }

  private exigerOuvert(match: MatchAvecContexte): void {
    // L'étape peut surcharger le mode du tournoi ; `null` signifie qu'elle en hérite.
    const mode = match.etape.modePronostic ?? match.etape.tournoi.modePronostic;
    if (mode === ModePronostic.ARBRE) {
      throw new ConflictException("Cette étape se pronostique par arbre complet, pas par match");
    }
    if (match.etape.format === TournoiFormat.FFA) {
      throw new ConflictException("Un lobby FFA ne se pronostique pas match par match");
    }
    if (!accepteLesPronostics(match, new Date())) {
      throw new ConflictException("Les pronostics sont fermés : le match a commencé ou est clos");
    }
  }

  private exigerAdversaires(match: MatchAvecContexte): [Adversaire, Adversaire] {
    const connus = match.participants.flatMap(({ id, slot, inscriptionId }) =>
      inscriptionId === null ? [] : [{ id, slot, inscriptionId }],
    );
    const [a, b] = connus;
    if (!a || !b || connus.length !== 2) {
      throw new ConflictException("Les deux participants du match ne sont pas encore connus");
    }
    return [a, b];
  }

  private exigerPredictionPossible(
    prediction: Prediction,
    match: MatchAvecContexte,
    [a, b]: [Adversaire, Adversaire],
  ): void {
    const refus = verifierPrediction(prediction, {
      format: match.etape.format,
      bestOf: match.bestOf,
      participants: [a.id, b.id],
    });
    if (refus) throw this.invalide(refus.champ, refus.message);
  }

  /**
   * Une ligne par participant. `placement` 1 désigne le vainqueur, deux `null` un match nul. On
   * enregistre l'inscription, pas le `MatchParticipant` : c'est elle que lit le barème.
   */
  private lignes({ gagnantId, score }: Prediction, adversaires: [Adversaire, Adversaire]) {
    return adversaires.map(({ id, slot, inscriptionId }) => ({
      slot,
      inscriptionId,
      score: score?.[id] ?? null,
      placement: gagnantId === null ? null : id === gagnantId ? 1 : 2,
    }));
  }

  /** `null` si le pronostic porte sur d'autres participants que ceux du match aujourd'hui. */
  private predictionActuelle(
    lignes: PronosticAvecPrediction["participants"],
    adversaires: [Adversaire, Adversaire],
  ): Prediction | null {
    const paires = adversaires.flatMap(({ id, inscriptionId }) => {
      const ligne = lignes.find((l) => l.inscriptionId === inscriptionId);
      return ligne ? [{ id, ligne }] : [];
    });
    if (paires.length !== 2) return null;

    const score: Record<string, number> = {};
    for (const { id, ligne } of paires) {
      if (ligne.score !== null) score[id] = ligne.score;
    }
    return {
      gagnantId: paires.find(({ ligne }) => ligne.placement === 1)?.id ?? null,
      score: Object.keys(score).length === 2 ? score : null,
    };
  }

  /** La condition est dans l'écriture : deux changements simultanés ne passent pas tous les deux. */
  private async changerStatut(
    id: string,
    statut: PronosticStatut,
    condition: Prisma.PronosticWhereInput,
    refus: string,
  ): Promise<PronosticAvecPrediction> {
    const { count } = await this.prisma.pronostic.updateMany({
      where: { AND: [{ id }, condition] },
      data: { statut },
    });
    const pronostic = await this.exigerExistant(id);
    if (count === 0) throw new ConflictException(refus);
    return pronostic;
  }

  private async exigerExistant(id: string): Promise<PronosticAvecPrediction> {
    const pronostic = await this.prisma.pronostic.findUnique({
      where: { id },
      include: AVEC_PREDICTION,
    });
    if (!pronostic) throw this.introuvable(id);
    return pronostic;
  }

  private introuvable(id: string): NotFoundException {
    return new NotFoundException(`Le pronostic avec l'ID "${id}" n'existe pas`);
  }

  /** La même forme que les erreurs de `ZodValidationPipe`, pour que le client lise le champ. */
  private invalide(field: string, message: string): BadRequestException {
    return new BadRequestException({
      message: "Validation failed",
      error: "BadRequest",
      errors: [{ field, message, code: "custom" }],
    });
  }
}
