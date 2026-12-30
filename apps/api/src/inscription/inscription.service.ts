import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import { InscriptionStatut, ModeInscription, ModeParticipant, TournoiStatut } from "@prisma/client";
import type { Inscription, Joueur, Prisma, Tournoi } from "@prisma/client";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import { PrismaService } from "../common/prisma/index.js";
import { TournoiService } from "../tournoi/tournoi.service.js";
import type { AuthUser } from "../auth/auth.types.js";
import {
  ChampsInscriptionSchema,
  validerReponses,
  type ChampInscription,
  type Reponses,
} from "./champs.js";
import { placeDisponible, promouvoirListeAttente, verrouillerTournoi } from "./liste-attente.js";
import type {
  CreateInscriptionAdminInput,
  CreateInscriptionInput,
  InscriptionListQuery,
} from "./inscription.schemas.js";

export type JoueurPublic = Pick<Joueur, "id" | "pseudo" | "nomAffiche">;

const JOUEUR_PUBLIC = { select: { id: true, pseudo: true, nomAffiche: true } } as const;

/** Une inscription avec son joueur. */
export type InscriptionAvecJoueur = Inscription & { joueur: JoueurPublic | null };

/** Ce qu'un visiteur voit d'un participant : jamais les réponses personnalisées ni le check-in. */
export interface InscriptionPublique {
  id: string;
  statut: InscriptionStatut;
  seed: number | null;
  inscritAt: Date;
  joueur: JoueurPublic | null;
}

export type MonInscription = InscriptionAvecJoueur & {
  /** Rang dans la liste d'attente, à partir de 1. `null` hors liste d'attente. */
  positionListeAttente: number | null;
};

/** Une inscription dans ces statuts occupe encore une place, ou en attend une. */
const STATUTS_ACTIFS: readonly InscriptionStatut[] = [
  InscriptionStatut.PENDING,
  InscriptionStatut.CONFIRMED,
  InscriptionStatut.WAITLISTED,
];

/** Un tournoi dans ces statuts a ses participants figés : le bracket peut déjà être généré. */
const STATUTS_TOURNOI_LANCES: readonly TournoiStatut[] = [
  TournoiStatut.LIVE,
  TournoiStatut.COMPLETED,
  TournoiStatut.ARCHIVED,
];

const enPublic = (inscription: InscriptionAvecJoueur): InscriptionPublique => ({
  id: inscription.id,
  statut: inscription.statut,
  seed: inscription.seed,
  inscritAt: inscription.inscritAt,
  joueur: inscription.joueur,
});

@Injectable()
export class InscriptionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tournoiService: TournoiService,
  ) {}

  // -------------------------------------------------------------------------------------
  // Lecture
  // -------------------------------------------------------------------------------------

  /**
   * Les participants d'un tournoi, dans l'ordre d'inscription. Un visiteur ne voit que les
   * participants confirmés, sans leurs réponses personnalisées ; l'admin voit tout, y compris les
   * demandes en attente et la liste d'attente. Un tournoi invisible pour l'appelant répond 404.
   */
  async listInscriptions(
    tournoiId: string,
    query: InscriptionListQuery,
    utilisateur?: AuthUser,
  ): Promise<InscriptionAvecJoueur[] | InscriptionPublique[]> {
    await this.tournoiVisible(tournoiId, utilisateur);
    const admin = utilisateur?.role === "ADMIN";

    // Un visiteur qui filtre sur ce qu'il n'a pas le droit de voir n'a rien à voir : liste vide,
    // plutôt qu'un filtre écrasé en silence (même règle que la liste des tournois).
    if (!admin && query.statut !== undefined && query.statut !== InscriptionStatut.CONFIRMED) {
      return [];
    }

    const inscriptions = await this.prisma.inscription.findMany({
      where: {
        tournoiId,
        ...(admin
          ? query.statut !== undefined && { statut: query.statut }
          : { statut: InscriptionStatut.CONFIRMED }),
      },
      orderBy: [{ inscritAt: "asc" }, { id: "asc" }],
      skip: query.skip,
      take: query.take,
      include: { joueur: JOUEUR_PUBLIC },
    });

    return admin ? inscriptions : inscriptions.map(enPublic);
  }

  /** L'inscription de l'utilisateur connecté, avec son rang s'il est en liste d'attente. */
  async getMonInscription(tournoiId: string, utilisateur: AuthUser): Promise<MonInscription> {
    await this.tournoiVisible(tournoiId, utilisateur);

    const joueur = await this.prisma.joueur.findUnique({
      where: { utilisateurId: utilisateur.id },
      select: { id: true },
    });
    const inscription = joueur
      ? await this.prisma.inscription.findUnique({
          where: { tournoiId_joueurId: { tournoiId, joueurId: joueur.id } },
          include: { joueur: JOUEUR_PUBLIC },
        })
      : null;

    if (!inscription || !STATUTS_ACTIFS.includes(inscription.statut)) {
      throw new NotFoundException("Vous n'êtes pas inscrit à ce tournoi");
    }

    let positionListeAttente: number | null = null;
    if (inscription.statut === InscriptionStatut.WAITLISTED) {
      const avant = await this.prisma.inscription.count({
        where: {
          tournoiId,
          statut: InscriptionStatut.WAITLISTED,
          OR: [
            { inscritAt: { lt: inscription.inscritAt } },
            { inscritAt: inscription.inscritAt, id: { lt: inscription.id } },
          ],
        },
      });
      positionListeAttente = avant + 1;
    }
    return { ...inscription, positionListeAttente };
  }

  // -------------------------------------------------------------------------------------
  // Inscription par le joueur
  // -------------------------------------------------------------------------------------

  /**
   * Inscrit l'utilisateur connecté. Selon le mode du tournoi, l'inscription est confirmée tout de
   * suite (`OUVERTE`, s'il reste une place), mise en liste d'attente (tournoi complet), ou en
   * attente de l'admin (`VALIDATION`).
   */
  async inscrire(
    tournoiId: string,
    utilisateur: AuthUser,
    input: CreateInscriptionInput,
  ): Promise<InscriptionAvecJoueur> {
    await this.tournoiVisible(tournoiId, utilisateur);

    return this.enTransaction(async (tx) => {
      const tournoi = await this.chargerVerrouille(tx, tournoiId);
      this.exigerInscriptionsOuvertes(tournoi);

      const champs = this.validerChamps(tournoi, input.champs, true);
      const joueur = await this.joueurPourUtilisateur(tx, utilisateur.id, utilisateur.pseudo);

      const existante = await tx.inscription.findUnique({
        where: { tournoiId_joueurId: { tournoiId, joueurId: joueur.id } },
      });
      if (existante) {
        if (STATUTS_ACTIFS.includes(existante.statut)) {
          throw new ConflictException("Vous êtes déjà inscrit à ce tournoi");
        }
        if (existante.statut === InscriptionStatut.REJECTED) {
          throw new ConflictException("Votre inscription à ce tournoi a été refusée");
        }
      }

      const statut =
        tournoi.modeInscription === ModeInscription.VALIDATION
          ? InscriptionStatut.PENDING
          : (await placeDisponible(tx, tournoiId, tournoi.places))
            ? InscriptionStatut.CONFIRMED
            : InscriptionStatut.WAITLISTED;

      return this.ecrire(tx, existante, tournoiId, joueur.id, statut, champs);
    });
  }

  /**
   * Retire l'utilisateur connecté du tournoi, et fait entrer le premier de la liste d'attente
   * si une place se libère. Refusé une fois le tournoi lancé : l'arbre est déjà généré.
   */
  async seDesinscrire(tournoiId: string, utilisateur: AuthUser): Promise<void> {
    await this.tournoiVisible(tournoiId, utilisateur);

    await this.enTransaction(async (tx) => {
      const tournoi = await this.chargerVerrouille(tx, tournoiId);
      if (STATUTS_TOURNOI_LANCES.includes(tournoi.statut)) {
        throw new ConflictException(
          "Le tournoi est lancé : contactez l'organisateur pour vous retirer",
        );
      }

      const joueur = await tx.joueur.findUnique({
        where: { utilisateurId: utilisateur.id },
        select: { id: true },
      });
      const inscription = joueur
        ? await tx.inscription.findUnique({
            where: { tournoiId_joueurId: { tournoiId, joueurId: joueur.id } },
          })
        : null;
      if (!inscription || !STATUTS_ACTIFS.includes(inscription.statut)) {
        throw new NotFoundException("Vous n'êtes pas inscrit à ce tournoi");
      }

      await tx.inscription.update({
        where: { id: inscription.id },
        data: { statut: InscriptionStatut.WITHDRAWN, checkInAt: null },
      });
      if (inscription.statut === InscriptionStatut.CONFIRMED) {
        await promouvoirListeAttente(tx, tournoiId, tournoi.places);
      }
    });
  }

  // -------------------------------------------------------------------------------------
  // Par l'admin
  // -------------------------------------------------------------------------------------

  /**
   * Inscrit un participant à la place de l'admin, confirmé d'office : c'est lui qui décide, la
   * validation et la liste d'attente ne s'appliquent pas. Possible quel que soit le mode du
   * tournoi, y compris `ADMIN`, et avant sa publication. Le tournoi complet refuse (409) : il
   * faut d'abord augmenter le nombre de places.
   */
  async inscrireParAdmin(
    tournoiId: string,
    input: CreateInscriptionAdminInput,
  ): Promise<InscriptionAvecJoueur> {
    return this.enTransaction(async (tx) => {
      const tournoi = await this.chargerVerrouille(tx, tournoiId);
      this.exigerModeSolo(tournoi);
      if (tournoi.statut !== TournoiStatut.DRAFT && tournoi.statut !== TournoiStatut.UPCOMING) {
        throw new ConflictException("Le tournoi est lancé : ses participants ne se modifient plus");
      }

      // Un admin qui inscrit à la main ne connaît pas toujours le rang ou le pseudo en jeu :
      // les champs obligatoires ne sont pas exigés, seul le type de ce qui est donné est vérifié.
      const champs = this.validerChamps(tournoi, input.champs, false);

      const joueur = input.utilisateurId
        ? await this.joueurPourCompte(tx, input.utilisateurId)
        : await this.joueurSansCompte(tx, tournoiId, input.pseudo ?? "");

      const existante = await tx.inscription.findUnique({
        where: { tournoiId_joueurId: { tournoiId, joueurId: joueur.id } },
      });
      if (existante && STATUTS_ACTIFS.includes(existante.statut)) {
        throw new ConflictException("Ce joueur est déjà inscrit à ce tournoi");
      }

      if (!(await placeDisponible(tx, tournoiId, tournoi.places))) {
        throw new ConflictException(
          `Le tournoi est complet (${tournoi.places} places) : augmentez le nombre de places avant d'inscrire quelqu'un`,
        );
      }

      // Une inscription retirée ou refusée est rouverte : l'admin peut ainsi réintégrer quelqu'un.
      return this.ecrire(tx, existante, tournoiId, joueur.id, InscriptionStatut.CONFIRMED, champs);
    });
  }

  /**
   * Décision de l'admin sur une inscription. Accepter une demande en attente la confirme, ou la
   * met en liste d'attente si le tournoi est complet. Refuser retire le participant, et libère
   * sa place pour le suivant de la liste d'attente.
   */
  async decider(
    tournoiId: string,
    inscriptionId: string,
    statut: "CONFIRMED" | "REJECTED",
  ): Promise<InscriptionAvecJoueur> {
    return this.enTransaction(async (tx) => {
      const tournoi = await this.chargerVerrouille(tx, tournoiId);
      if (STATUTS_TOURNOI_LANCES.includes(tournoi.statut)) {
        throw new ConflictException("Le tournoi est lancé : ses participants ne se modifient plus");
      }

      const inscription = await tx.inscription.findFirst({
        where: { id: inscriptionId, tournoiId },
      });
      if (!inscription) {
        throw new NotFoundException(
          `L'inscription "${inscriptionId}" n'existe pas dans ce tournoi`,
        );
      }

      const accepter = statut === InscriptionStatut.CONFIRMED;
      const possible = accepter
        ? inscription.statut === InscriptionStatut.PENDING
        : STATUTS_ACTIFS.includes(inscription.statut);
      if (!possible) {
        throw new ConflictException(
          `Une inscription ${libelleStatut(inscription.statut)} ne peut pas être ${accepter ? "acceptée" : "refusée"}`,
        );
      }

      const nouveau = accepter
        ? (await placeDisponible(tx, tournoiId, tournoi.places))
          ? InscriptionStatut.CONFIRMED
          : InscriptionStatut.WAITLISTED
        : InscriptionStatut.REJECTED;

      const mise = await tx.inscription.update({
        where: { id: inscription.id },
        data: {
          statut: nouveau,
          ...(nouveau === InscriptionStatut.REJECTED && { checkInAt: null }),
        },
        include: { joueur: JOUEUR_PUBLIC },
      });

      if (inscription.statut === InscriptionStatut.CONFIRMED && !accepter) {
        await promouvoirListeAttente(tx, tournoiId, tournoi.places);
      }
      return mise;
    });
  }

  // -------------------------------------------------------------------------------------

  /** Le tournoi, ou 404 s'il n'existe pas ou qu'il est invisible pour l'appelant. */
  private async tournoiVisible(tournoiId: string, utilisateur?: AuthUser): Promise<Tournoi> {
    const tournoi = await this.tournoiService.getTournoiById(tournoiId, utilisateur);
    if (!tournoi) {
      throw new NotFoundException(`Le tournoi avec l'ID "${tournoiId}" n'existe pas`);
    }
    return tournoi;
  }

  private async chargerVerrouille(
    tx: Prisma.TransactionClient,
    tournoiId: string,
  ): Promise<Tournoi> {
    const tournoi = await verrouillerTournoi(tx, tournoiId);
    if (!tournoi) {
      throw new NotFoundException(`Le tournoi avec l'ID "${tournoiId}" n'existe pas`);
    }
    return tournoi;
  }

  private exigerModeSolo(tournoi: Tournoi): void {
    if (tournoi.modeParticipant === ModeParticipant.EQUIPE) {
      throw new ConflictException(
        "Ce tournoi se joue par équipes : l'inscription passe par une équipe, pas par un joueur seul",
      );
    }
  }

  /** Ce qu'un joueur peut faire seul : le tournoi doit être solo, publié, ouvert, et pas lancé. */
  private exigerInscriptionsOuvertes(tournoi: Tournoi): void {
    this.exigerModeSolo(tournoi);
    if (tournoi.modeInscription === ModeInscription.ADMIN) {
      throw new ForbiddenException("Les inscriptions à ce tournoi sont gérées par l'organisateur");
    }
    if (tournoi.statut === TournoiStatut.DRAFT) {
      throw new ConflictException("Les inscriptions ne sont pas encore ouvertes");
    }
    if (tournoi.statut !== TournoiStatut.UPCOMING) {
      throw new ConflictException("Les inscriptions sont closes");
    }
  }

  private validerChamps(
    tournoi: Tournoi,
    brutes: Record<string, unknown> | undefined,
    exigerObligatoires: boolean,
  ): Reponses {
    let definitions: ChampInscription[] = [];
    if (tournoi.champsInscription !== null) {
      const lues = ChampsInscriptionSchema.safeParse(tournoi.champsInscription);
      if (!lues.success) {
        throw new InternalServerErrorException(
          "Les champs d'inscription de ce tournoi sont illisibles",
        );
      }
      definitions = lues.data;
    }

    const resultat = validerReponses(definitions, brutes, { exigerObligatoires });
    if (!resultat.ok) {
      throw new BadRequestException({
        message: "Validation failed",
        error: "BadRequest",
        errors: resultat.erreurs,
      });
    }
    return resultat.valeur;
  }

  /** Le joueur d'un compte. Créé à la première inscription, avec le pseudo du compte. */
  private async joueurPourUtilisateur(
    tx: Prisma.TransactionClient,
    utilisateurId: string,
    pseudo: string,
  ): Promise<Joueur> {
    return tx.joueur.upsert({
      where: { utilisateurId },
      create: { utilisateurId, pseudo },
      update: {},
    });
  }

  private async joueurPourCompte(
    tx: Prisma.TransactionClient,
    utilisateurId: string,
  ): Promise<Joueur> {
    const utilisateur = await tx.utilisateur.findUnique({
      where: { id: utilisateurId },
      select: { id: true, pseudo: true },
    });
    if (!utilisateur) {
      throw new NotFoundException(`Le compte "${utilisateurId}" n'existe pas`);
    }
    return this.joueurPourUtilisateur(tx, utilisateur.id, utilisateur.pseudo);
  }

  /**
   * Un joueur sans compte, créé pour ce tournoi. Deux participants ne peuvent pas porter le même
   * pseudo (sans tenir compte de la casse) dans un même tournoi : on ne saurait plus les distinguer.
   */
  private async joueurSansCompte(
    tx: Prisma.TransactionClient,
    tournoiId: string,
    pseudo: string,
  ): Promise<Joueur> {
    const homonyme = await tx.inscription.findFirst({
      where: {
        tournoiId,
        statut: { in: [...STATUTS_ACTIFS] },
        joueur: { pseudo: { equals: pseudo, mode: "insensitive" } },
      },
      select: { id: true },
    });
    if (homonyme) {
      throw new ConflictException(`Un participant s'appelle déjà « ${pseudo} » dans ce tournoi`);
    }
    return tx.joueur.create({ data: { pseudo } });
  }

  /** Crée l'inscription, ou rouvre une inscription retirée ou refusée, qui repart au bout de la file. */
  private async ecrire(
    tx: Prisma.TransactionClient,
    existante: Inscription | null,
    tournoiId: string,
    joueurId: string,
    statut: InscriptionStatut,
    champs: Reponses,
  ): Promise<InscriptionAvecJoueur> {
    const champsPersonnalises = champs as Prisma.InputJsonValue;
    if (existante) {
      return tx.inscription.update({
        where: { id: existante.id },
        data: { statut, inscritAt: new Date(), checkInAt: null, champsPersonnalises },
        include: { joueur: JOUEUR_PUBLIC },
      });
    }
    return tx.inscription.create({
      data: { tournoiId, joueurId, statut, champsPersonnalises },
      include: { joueur: JOUEUR_PUBLIC },
    });
  }

  /** Une transaction, avec la collision d'unicité (deux requêtes simultanées) traduite en 409. */
  private async enTransaction<T>(
    travail: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(travail);
    } catch (error) {
      if (error instanceof PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException("Cette inscription existe déjà : rechargez et recommencez");
      }
      throw error;
    }
  }
}

function libelleStatut(statut: InscriptionStatut): string {
  switch (statut) {
    case InscriptionStatut.PENDING:
      return "en attente de validation";
    case InscriptionStatut.CONFIRMED:
      return "confirmée";
    case InscriptionStatut.WAITLISTED:
      return "en liste d'attente";
    case InscriptionStatut.REJECTED:
      return "refusée";
    case InscriptionStatut.WITHDRAWN:
      return "retirée";
  }
}
