import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { EtapeStatut, TournoiStatut } from "@prisma/client";
import type { Etape, Prisma } from "@prisma/client";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import { PrismaService } from "../common/prisma/index.js";
import { TournoiService } from "../tournoi/tournoi.service.js";
import type { AuthUser } from "../auth/auth.types.js";
import {
  estPret,
  sontBloquants,
  verifierCoherence,
  type EtapeAVerifier,
  type Probleme,
} from "./etape.coherence.js";
import { parseConfigEtape } from "./etape.config.js";
import type { CreateEtapeInput, UpdateEtapeInput } from "./etape.schemas.js";

/** Un tournoi dans ces statuts n'accepte plus de changement dans ses étapes. */
const STATUTS_TOURNOI_FIGES: readonly TournoiStatut[] = [
  TournoiStatut.LIVE,
  TournoiStatut.COMPLETED,
  TournoiStatut.ARCHIVED,
];

export interface VerificationEtapes {
  /** Vrai quand rien n'empêche de lancer le tournoi : aucune erreur, aucune étape à compléter. */
  pret: boolean;
  problemes: Probleme[];
}

const enVerification = (
  etape: Pick<Etape, "ordre" | "nom" | "format" | "config">,
): EtapeAVerifier => ({
  ordre: etape.ordre,
  nom: etape.nom,
  format: etape.format,
  config: etape.config,
});

/** Deux problèmes sont « le même » s'ils ont le même code et le même message (qui nomme l'étape). */
const cleProbleme = (probleme: Probleme): string => `${probleme.code}:${probleme.message}`;

@Injectable()
export class EtapeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tournoiService: TournoiService,
  ) {}

  /**
   * Les étapes d'un tournoi, dans l'ordre. Un tournoi sur invitation reste invisible pour qui n'y
   * a pas accès : ses étapes répondent 404, comme le tournoi lui-même.
   */
  async listEtapes(tournoiId: string, utilisateur?: AuthUser): Promise<Etape[]> {
    const tournoi = await this.tournoiService.getTournoiById(tournoiId, utilisateur);
    if (!tournoi) {
      throw new NotFoundException(`Le tournoi avec l'ID "${tournoiId}" n'existe pas`);
    }
    return this.prisma.etape.findMany({ where: { tournoiId }, orderBy: { ordre: "asc" } });
  }

  /** Ajoute une étape (admin), en dernier ou à la position demandée. */
  async createEtape(tournoiId: string, input: CreateEtapeInput): Promise<Etape> {
    return this.enTransaction(async (tx) => {
      const existantes = await this.chargerModifiables(tx, tournoiId);

      const position = input.ordre ?? existantes.length + 1;
      if (position > existantes.length + 1) {
        throw new BadRequestException(
          `L'ordre doit être compris entre 1 et ${existantes.length + 1} (le tournoi a ${existantes.length} étape(s))`,
        );
      }

      const nouvelle: EtapeAVerifier = {
        ordre: position,
        nom: input.nom,
        format: input.format,
        config: input.config,
      };
      const decalees = existantes.map((e) => ({
        ...enVerification(e),
        ordre: e.ordre >= position ? e.ordre + 1 : e.ordre,
      }));
      this.refuserSiIncoherent(existantes.map(enVerification), [...decalees, nouvelle]);

      // Du dernier au premier : chaque étape décalée prend une place déjà libérée, la
      // contrainte d'unicité (tournoi, ordre) n'est jamais violée en cours de route.
      const adecaler = existantes
        .filter((e) => e.ordre >= position)
        .sort((a, b) => b.ordre - a.ordre);
      for (const etape of adecaler) {
        await tx.etape.update({ where: { id: etape.id }, data: { ordre: etape.ordre + 1 } });
      }

      return tx.etape.create({
        data: {
          tournoiId,
          nom: input.nom,
          ordre: position,
          type: input.type,
          format: input.format,
          config: input.config,
          modePronostic: input.modePronostic ?? null,
          commenceAt: input.commenceAt ?? null,
          termineAt: input.termineAt ?? null,
        },
      });
    });
  }

  /** Modifie une étape (admin). Seuls les champs fournis changent. */
  async updateEtape(tournoiId: string, id: string, input: UpdateEtapeInput): Promise<Etape> {
    return this.enTransaction(async (tx) => {
      const existantes = await this.chargerModifiables(tx, tournoiId);
      const etape = existantes.find((e) => e.id === id);
      if (!etape) {
        throw new NotFoundException(`L'étape "${id}" n'existe pas dans ce tournoi`);
      }

      const format = input.format ?? etape.format;
      let config: Prisma.InputJsonValue | undefined;
      if (input.config !== undefined) {
        const lue = parseConfigEtape(format, input.config);
        if (!lue.ok) {
          throw new BadRequestException({
            message: "Validation failed",
            error: "BadRequest",
            errors: lue.erreurs,
          });
        }
        config = lue.valeur.config;
      }

      const commenceAt = input.commenceAt !== undefined ? input.commenceAt : etape.commenceAt;
      const termineAt = input.termineAt !== undefined ? input.termineAt : etape.termineAt;
      if (commenceAt && termineAt && commenceAt >= termineAt) {
        throw new BadRequestException("La date de début doit être antérieure à la date de fin");
      }

      const apres = existantes.map((e) =>
        e.id === id
          ? { ordre: e.ordre, nom: input.nom ?? e.nom, format, config: config ?? e.config }
          : enVerification(e),
      );
      this.refuserSiIncoherent(existantes.map(enVerification), apres);

      return tx.etape.update({
        where: { id },
        data: {
          ...(input.nom !== undefined && { nom: input.nom }),
          ...(input.type !== undefined && { type: input.type }),
          ...(input.format !== undefined && { format: input.format }),
          ...(config !== undefined && { config }),
          ...(input.modePronostic !== undefined && { modePronostic: input.modePronostic }),
          ...(input.commenceAt !== undefined && { commenceAt: input.commenceAt }),
          ...(input.termineAt !== undefined && { termineAt: input.termineAt }),
        },
      });
    });
  }

  /**
   * Réordonne les étapes (admin). `ids` donne tous les identifiants du tournoi, chacun une
   * fois, dans le nouvel ordre.
   */
  async reorderEtapes(tournoiId: string, ids: readonly string[]): Promise<Etape[]> {
    return this.enTransaction(async (tx) => {
      const existantes = await this.chargerModifiables(tx, tournoiId);

      const connues = new Set(existantes.map((e) => e.id));
      if (ids.length !== existantes.length || ids.some((id) => !connues.has(id))) {
        throw new BadRequestException(
          `La liste doit contenir exactement les ${existantes.length} étape(s) du tournoi, chacune une fois`,
        );
      }

      const nouvelOrdre = new Map(ids.map((id, index) => [id, index + 1]));
      const apres = existantes.map((e) => ({
        ...enVerification(e),
        ordre: nouvelOrdre.get(e.id) ?? e.ordre,
      }));
      this.refuserSiIncoherent(existantes.map(enVerification), apres);

      const deplacees = existantes.filter((e) => nouvelOrdre.get(e.id) !== e.ordre);

      // Deux temps : d'abord des ordres négatifs, qui ne peuvent collisionner avec aucun ordre
      // existant, puis les ordres définitifs. Un échange direct violerait l'unicité (tournoi, ordre).
      for (const etape of deplacees) {
        await tx.etape.update({
          where: { id: etape.id },
          data: { ordre: -(nouvelOrdre.get(etape.id) ?? 0) },
        });
      }
      for (const etape of deplacees) {
        await tx.etape.update({
          where: { id: etape.id },
          data: { ordre: nouvelOrdre.get(etape.id) ?? etape.ordre },
        });
      }

      return tx.etape.findMany({ where: { tournoiId }, orderBy: { ordre: "asc" } });
    });
  }

  /**
   * Supprime une étape (admin) et referme le trou dans l'ordre. Ne vérifie pas la cohérence
   * de ce qui reste : supprimer est souvent le premier geste pour corriger un enchaînement, le
   * refuser parce qu'il est cassé empêcherait de le réparer. `verifier` dit où l'on en est.
   */
  async deleteEtape(tournoiId: string, id: string): Promise<void> {
    await this.enTransaction(async (tx) => {
      const existantes = await this.chargerModifiables(tx, tournoiId);
      const etape = existantes.find((e) => e.id === id);
      if (!etape) {
        throw new NotFoundException(`L'étape "${id}" n'existe pas dans ce tournoi`);
      }

      await tx.etape.delete({ where: { id } });

      // Du plus petit au plus grand : chaque étape prend la place que la précédente vient de quitter.
      const suivantes = existantes
        .filter((e) => e.ordre > etape.ordre)
        .sort((a, b) => a.ordre - b.ordre);
      for (const suivante of suivantes) {
        await tx.etape.update({ where: { id: suivante.id }, data: { ordre: suivante.ordre - 1 } });
      }
    });
  }

  /**
   * Dit si l'enchaînement d'étapes est prêt à être lancé. Avec `participants`, vérifie aussi que
   * chaque étape reçoit assez de monde, et que « les qualifiés ≤ les participants » : le nombre
   * d'inscrits n'est connu qu'au lancement, c'est donc là, et à la demande, que ça se vérifie.
   */
  async verifier(tournoiId: string, participants?: number): Promise<VerificationEtapes> {
    const tournoi = await this.prisma.tournoi.findUnique({
      where: { id: tournoiId },
      select: { id: true },
    });
    if (!tournoi) {
      throw new NotFoundException(`Le tournoi avec l'ID "${tournoiId}" n'existe pas`);
    }

    const etapes = await this.prisma.etape.findMany({
      where: { tournoiId },
      orderBy: { ordre: "asc" },
    });
    const problemes = verifierCoherence(etapes.map(enVerification), { participants });
    return { pret: estPret(problemes), problemes };
  }

  // -------------------------------------------------------------------------------------

  /**
   * Charge les étapes d'un tournoi pour les modifier, en refusant si c'est trop tard : tournoi
   * lancé ou terminé, ou une étape déjà démarrée. Une fois les matchs générés, changer le format
   * ou l'ordre ne voudrait plus rien dire.
   */
  private async chargerModifiables(
    tx: Prisma.TransactionClient,
    tournoiId: string,
  ): Promise<Etape[]> {
    const tournoi = await tx.tournoi.findUnique({
      where: { id: tournoiId },
      select: { id: true, statut: true },
    });
    if (!tournoi) {
      throw new NotFoundException(`Le tournoi avec l'ID "${tournoiId}" n'existe pas`);
    }

    const etapes = await tx.etape.findMany({ where: { tournoiId }, orderBy: { ordre: "asc" } });

    if (
      STATUTS_TOURNOI_FIGES.includes(tournoi.statut) ||
      etapes.some((etape) => etape.statut !== EtapeStatut.UPCOMING)
    ) {
      throw new ConflictException(
        "Les étapes ne se modifient plus une fois le tournoi lancé ou une étape démarrée",
      );
    }
    return etapes;
  }

  /**
   * Refuse la modification si elle introduit une erreur de cohérence. Les erreurs déjà présentes
   * avant elle ne comptent pas : sinon un enchaînement cassé (par une suppression, par exemple)
   * interdirait toute modification, y compris celle qui le répare.
   */
  private refuserSiIncoherent(
    avant: readonly EtapeAVerifier[],
    apres: readonly EtapeAVerifier[],
  ): void {
    const connus = new Set(sontBloquants(verifierCoherence(avant)).map(cleProbleme));
    const nouveaux = sontBloquants(verifierCoherence(apres)).filter(
      (probleme) => !connus.has(cleProbleme(probleme)),
    );
    if (nouveaux.length === 0) return;

    throw new BadRequestException({
      message: "Configuration des étapes incohérente",
      error: "BadRequest",
      errors: nouveaux.map((probleme) => ({
        field: probleme.etape === null ? "etapes" : `etapes[${probleme.etape}]`,
        message: probleme.message,
        code: probleme.code,
      })),
    });
  }

  /** Une transaction, avec l'unicité (tournoi, ordre) traduite en 409 : deux admins qui ajoutent en même temps. */
  private async enTransaction<T>(
    travail: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(travail);
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException(
          "Les étapes du tournoi viennent de changer : rechargez la liste et recommencez",
        );
      }
      throw error;
    }
  }
}
