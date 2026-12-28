import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import { PrismaService } from "../common/prisma/index.js";
import type { Pronostic } from "@prisma/client";
import { PronosticStatut } from "@prisma/client";
import type {
  CreatePronosticInput,
  UpdatePronosticInput,
  PronosticListQuery,
} from "./pronostic.schemas.js";

@Injectable()
export class PronosticService {
  constructor(private readonly prisma: PrismaService) {}

  async createPronostic(input: CreatePronosticInput): Promise<Pronostic> {
    const utilisateur = await this.prisma.utilisateur.findUnique({
      where: { id: input.utilisateurId },
    });

    if (!utilisateur) {
      throw new NotFoundException(`L'utilisateur avec l'ID "${input.utilisateurId}" n'existe pas`);
    }

    const match = await this.prisma.match.findUnique({
      where: { id: input.matchId },
      include: {
        etape: {
          include: { tournoi: true },
        },
      },
    });

    if (!match) {
      throw new NotFoundException(`Le match avec l'ID "${input.matchId}" n'existe pas`);
    }

    if (!match.etape) {
      throw new BadRequestException("Le match n'est pas associé à une étape");
    }

    if (!match.etape.tournoi) {
      throw new BadRequestException("L'étape du match n'est pas associée à un tournoi");
    }

    if (match.statut === "COMPLETED") {
      throw new ConflictException("Impossible de pronostiquer sur un match terminé");
    }

    const modePronostic = match.etape.tournoi.modePronostic;
    if (!modePronostic || modePronostic === "ARBRE") {
      throw new ConflictException(
        "Les pronostics match par match ne sont pas autorisés pour ce tournoi",
      );
    }

    if (input.gagnantPredictionId) {
      const gagnant = await this.prisma.matchParticipant.findUnique({
        where: { id: input.gagnantPredictionId },
      });

      if (!gagnant) {
        throw new NotFoundException(
          `Le participant avec l'ID "${input.gagnantPredictionId}" n'existe pas`,
        );
      }

      if (gagnant.matchId !== input.matchId) {
        throw new BadRequestException("Le participant prédit n'est pas un participant du match");
      }
    }

    const existingPronostic = await this.prisma.pronostic.findUnique({
      where: {
        utilisateurId_matchId: {
          utilisateurId: input.utilisateurId,
          matchId: input.matchId,
        },
      },
    });

    if (existingPronostic) {
      throw new ConflictException("L'utilisateur a déjà un pronostic sur ce match");
    }

    return this.prisma.pronostic.create({
      data: {
        utilisateur: {
          connect: { id: input.utilisateurId },
        },
        match: {
          connect: { id: input.matchId },
        },
        participants: {
          create: input.scorePredictionId
            ? [
                {
                  slot: 0,
                  score: input.scorePredictionId.manche1,
                  inscription: input.gagnantPredictionId
                    ? {
                        connect: {
                          id: input.gagnantPredictionId,
                        },
                      }
                    : undefined,
                },
              ]
            : [],
        },
      },
    });
  }

  async getPronostic(id: string): Promise<Pronostic | null> {
    return this.prisma.pronostic.findUnique({
      where: { id },
    });
  }

  async listPronostics(query: PronosticListQuery): Promise<Pronostic[]> {
    return this.prisma.pronostic.findMany({
      skip: query.skip,
      take: query.take,
      orderBy: { createdAt: "desc" },
    });
  }

  async listPronosticsForMatch(matchId: string): Promise<Pronostic[]> {
    return this.prisma.pronostic.findMany({
      where: { matchId },
      include: {
        participants: true,
      },
    });
  }

  async listPronosticsForUtilisateur(utilisateurId: string): Promise<Pronostic[]> {
    return this.prisma.pronostic.findMany({
      where: { utilisateurId },
      include: {
        participants: true,
      },
    });
  }

  async updatePronostic(id: string, input: UpdatePronosticInput): Promise<Pronostic> {
    const pronostic = await this.prisma.pronostic.findUnique({
      where: { id },
    });

    if (!pronostic) {
      throw new NotFoundException(`Le pronostic avec l'ID "${id}" n'existe pas`);
    }

    if (pronostic.statut === PronosticStatut.LOCKED) {
      throw new ConflictException("Impossible de modifier un pronostic verrouillé");
    }

    if (pronostic.statut === PronosticStatut.SCORED) {
      throw new ConflictException("Impossible de modifier un pronostic évalué");
    }

    if (pronostic.statut === PronosticStatut.CANCELED) {
      throw new ConflictException("Impossible de modifier un pronostic annulé");
    }

    const match = await this.prisma.match.findUnique({
      where: { id: pronostic.matchId },
    });

    if (!match) {
      throw new BadRequestException("Le match associé au pronostic n'existe pas");
    }

    if (match.statut === "COMPLETED") {
      throw new ConflictException("Impossible de modifier un pronostic sur un match terminé");
    }

    if (input.gagnantPredictionId) {
      const gagnant = await this.prisma.matchParticipant.findUnique({
        where: { id: input.gagnantPredictionId },
      });

      if (!gagnant) {
        throw new NotFoundException(
          `Le participant avec l'ID "${input.gagnantPredictionId}" n'existe pas`,
        );
      }

      if (gagnant.matchId !== pronostic.matchId) {
        throw new BadRequestException("Le participant prédit n'est pas un participant du match");
      }
    }

    return this.prisma.pronostic.update({
      where: { id },
      data: {
        participants: input.scorePredictionId
          ? {
              upsert: [
                {
                  where: {
                    pronosticId_slot: {
                      pronosticId: id,
                      slot: 0,
                    },
                  },
                  create: {
                    slot: 0,
                    score: input.scorePredictionId.manche1,
                    inscription: input.gagnantPredictionId
                      ? {
                          connect: {
                            id: input.gagnantPredictionId,
                          },
                        }
                      : undefined,
                  },
                  update: {
                    score: input.scorePredictionId.manche1,
                    inscription: input.gagnantPredictionId
                      ? {
                          connect: {
                            id: input.gagnantPredictionId,
                          },
                        }
                      : undefined,
                  },
                },
              ],
            }
          : undefined,
      },
    });
  }

  async lockPronostic(id: string): Promise<Pronostic> {
    const pronostic = await this.prisma.pronostic.findUnique({
      where: { id },
    });

    if (!pronostic) {
      throw new NotFoundException(`Le pronostic avec l'ID "${id}" n'existe pas`);
    }

    if (pronostic.statut !== PronosticStatut.SUBMITTED) {
      throw new ConflictException("Seul un pronostic soumis peut être verrouillé");
    }

    return this.prisma.pronostic.update({
      where: { id },
      data: {
        statut: PronosticStatut.LOCKED,
      },
    });
  }

  async cancelPronostic(id: string): Promise<Pronostic> {
    const pronostic = await this.prisma.pronostic.findUnique({
      where: { id },
    });

    if (!pronostic) {
      throw new NotFoundException(`Le pronostic avec l'ID "${id}" n'existe pas`);
    }

    return this.prisma.pronostic.update({
      where: { id },
      data: {
        statut: PronosticStatut.CANCELED,
      },
    });
  }

  async deletePronostic(id: string): Promise<void> {
    const pronostic = await this.prisma.pronostic.findUnique({
      where: { id },
    });

    if (!pronostic) {
      throw new NotFoundException(`Le pronostic avec l'ID "${id}" n'existe pas`);
    }

    await this.prisma.pronostic.delete({
      where: { id },
    });
  }
}
