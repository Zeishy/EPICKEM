import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import type { PrismaService } from "../../common/prisma/index.js";
import type { DomainEventBusService } from "../../common/events/index.js";
import type { TournoiService } from "../../tournoi/tournoi.service.js";
import type { AuthUser } from "../../auth/auth.types.js";
import { ResultatService } from "../resultat.service.js";
import type { SaisirMancheInput } from "../resultat.schemas.js";
import { monterEtape, type EtapeSimulee, type OptionsEtape } from "./base-simulee.js";

const admin: AuthUser = { id: "u-admin", email: "a@x", pseudo: "admin", role: "ADMIN" };

/** Une saisie sans statistique : `gagnant` est le participant (par numéro de slot) qui gagne la manche. */
function duel(
  matchOrdre: number,
  gagnant: 0 | 1 | "nul",
  extra: Partial<SaisirMancheInput> = {},
): SaisirMancheInput {
  const places = gagnant === "nul" ? [1, 1] : [gagnant === 0 ? 1 : 2, gagnant === 1 ? 1 : 2];
  return {
    resultats: [
      { participantId: `m${matchOrdre}-s0`, placement: places[0] ?? 1 },
      { participantId: `m${matchOrdre}-s1`, placement: places[1] ?? 2 },
    ],
    statistiques: [],
    ...extra,
  };
}

describe("ResultatService", () => {
  let monde: EtapeSimulee;
  let bus: { emitMatchResultRecorded: ReturnType<typeof vi.fn> };
  let tournoiService: { getTournoiById: ReturnType<typeof vi.fn> };
  let service: ResultatService;

  const monter = (options: OptionsEtape) => {
    monde = monterEtape(options);
    service = new ResultatService(
      monde.prisma as unknown as PrismaService,
      tournoiService as unknown as TournoiService,
      bus as unknown as DomainEventBusService,
    );
  };

  beforeEach(() => {
    bus = { emitMatchResultRecorded: vi.fn(() => "evt-1") };
    tournoiService = { getTournoiById: vi.fn() };
  });

  // =====================================================================================
  describe("élimination simple : saisir une manche", () => {
    beforeEach(() => {
      // 4 participants : m1 = i1 contre i4, m2 = i2 contre i3, m3 = la finale.
      monter({ format: "SINGLE_ELIMINATION", participants: 4 });
    });

    it("termine un BO1, et place le vainqueur dans le match suivant", async () => {
      const resultat = await service.saisirManche("m1", 1, duel(1, 0), admin);

      expect(resultat.match).toMatchObject({
        statut: "COMPLETED",
        termine: true,
        vainqueurId: "m1-s0",
        nul: false,
      });
      expect(resultat.avance).toHaveLength(1);
      expect(resultat.avance[0]).toMatchObject({ ordre: 3, inscriptionId: "i1" });
      expect(monde.lire.inscriptions(3).filter((i) => i !== null)).toStrictEqual(["i1"]);
    });

    it("le vainqueur d'un match est celui qui a la place 1, quel que soit son slot", async () => {
      await service.saisirManche("m1", 1, duel(1, 1), admin);

      expect(monde.lire.inscriptions(3)).toContain("i4");
      expect(monde.lire.inscriptions(3)).not.toContain("i1");
    });

    it("n'écrit pas le même participant deux fois : le deuxième vainqueur prend l'autre slot", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      await service.saisirManche("m2", 1, duel(2, 0), admin);

      expect([...monde.lire.inscriptions(3)].sort()).toStrictEqual(["i1", "i2"]);
    });

    it("écrit le résultat, son auteur, et le cache du match", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);

      const [manche] = monde.lire.manches(1);
      expect(manche?.numero).toBe(1);
      expect(manche?.resultats).toHaveLength(2);
      expect(manche?.resultats.every((r) => r.version === 1 && r.auteurId === "u-admin")).toBe(
        true,
      );
      const parSlot = monde.lire.participants(1);
      expect(parSlot.map((p) => [p.score, p.placement])).toStrictEqual([
        [1, 1],
        [0, 2],
      ]);
      expect(monde.lire.match(1)?.statut).toBe("COMPLETED");
      expect(monde.lire.match(1)?.termineAt).toBeInstanceOf(Date);
    });

    it("joue un arbre entier à travers le service : les finalistes sont ceux des demi-finales", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      await service.saisirManche("m2", 1, duel(2, 1), admin);
      expect(monde.lire.inscriptions(3).sort()).toStrictEqual(["i1", "i3"]);

      const finale = await service.saisirManche("m3", 1, duel(3, 1), admin);

      expect(finale.match.vainqueurId).toBe("m3-s1");
      expect(finale.avance).toStrictEqual([]);
    });
  });

  // =====================================================================================
  describe("manche après manche (BO3)", () => {
    beforeEach(() => {
      monter({
        format: "SINGLE_ELIMINATION",
        participants: 4,
        config: { bestOf: { defaut: 3 } },
      });
    });

    it("la 1re manche ne décide pas : le match passe en cours, rien n'avance", async () => {
      const resultat = await service.saisirManche("m1", 1, duel(1, 0), admin);

      expect(resultat.match).toMatchObject({ statut: "LIVE", termine: false, vainqueurId: null });
      expect(resultat.avance).toStrictEqual([]);
      expect(monde.lire.match(1)?.commenceAt).toBeInstanceOf(Date);
      expect(monde.lire.match(1)?.termineAt).toBeNull();
      expect(monde.lire.inscriptions(3)).toStrictEqual([null, null]);
    });

    it("garde le score en manches du match en cours dans le cache", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);

      expect(monde.lire.participants(1).map((p) => p.score)).toStrictEqual([1, 0]);
      expect(monde.lire.participants(1).map((p) => p.placement)).toStrictEqual([null, null]);
    });

    it("2-0 décide le match et le fait avancer", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      const resultat = await service.saisirManche("m1", 2, duel(1, 0), admin);

      expect(resultat.match).toMatchObject({ termine: true, vainqueurId: "m1-s0" });
      expect(resultat.avance).toHaveLength(1);
    });

    it("2-1 se joue en trois manches", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      await service.saisirManche("m1", 2, duel(1, 1), admin);
      const resultat = await service.saisirManche("m1", 3, duel(1, 1), admin);

      expect(resultat.match).toMatchObject({ termine: true, vainqueurId: "m1-s1" });
      expect(resultat.match.victoires).toStrictEqual({ "m1-s0": 1, "m1-s1": 2 });
    });

    it("refuse une manche une fois le match décidé", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      await service.saisirManche("m1", 2, duel(1, 0), admin);

      await expect(service.saisirManche("m1", 3, duel(1, 1), admin)).rejects.toThrow("déjà décidé");
      expect(monde.lire.manches(1)).toHaveLength(2);
    });

    it("refuse une manche qui saute un numéro, et dit laquelle saisir", async () => {
      await expect(service.saisirManche("m1", 2, duel(1, 0), admin)).rejects.toThrow(
        "n°1, pas la n°2",
      );
    });

    it("refuse une manche au-delà du format du match", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      await service.saisirManche("m1", 2, duel(1, 1), admin);

      await expect(service.saisirManche("m1", 4, duel(1, 0), admin)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  // =====================================================================================
  describe("corrections", () => {
    beforeEach(() => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4 });
    });

    it("exige une raison", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);

      const erreur: unknown = await service
        .saisirManche("m1", 1, duel(1, 1), admin)
        .catch((e: unknown) => e);

      expect(erreur).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify((erreur as BadRequestException).getResponse())).toContain(
        "RAISON_REQUISE",
      );
    });

    it("ajoute une version sans effacer la précédente, avec sa raison", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);

      const resultat = await service.saisirManche(
        "m1",
        1,
        duel(1, 1, { raison: "erreur de saisie" }),
        admin,
      );

      expect(resultat).toMatchObject({ correction: true, version: 2 });
      const [manche] = monde.lire.manches(1);
      expect(manche?.resultats.map((r) => r.version).sort()).toStrictEqual([1, 1, 2, 2]);
      expect(
        manche?.resultats
          .filter((r) => r.version === 2)
          .every((r) => r.raison === "erreur de saisie"),
      ).toBe(true);
      expect(monde.lire.manches(1)).toHaveLength(1);
    });

    it("tant que la suite n'est pas jouée, change le participant du match suivant", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      expect(monde.lire.inscriptions(3)).toContain("i1");

      const resultat = await service.saisirManche("m1", 1, duel(1, 1, { raison: "litige" }), admin);

      expect(monde.lire.inscriptions(3)).toContain("i4");
      expect(monde.lire.inscriptions(3)).not.toContain("i1");
      expect(resultat.avance).toContainEqual(
        expect.objectContaining({ ordre: 3, inscriptionId: "i4" }),
      );
    });

    it("ne touche pas au match suivant quand le vainqueur ne change pas", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);

      const resultat = await service.saisirManche(
        "m1",
        1,
        {
          resultats: [
            { participantId: "m1-s0", placement: 1, score: 13 },
            { participantId: "m1-s1", placement: 2, score: 12 },
          ],
          statistiques: [],
          raison: "score précisé",
        },
        admin,
      );

      expect(resultat.avance).toStrictEqual([]);
      expect(monde.lire.inscriptions(3)).toContain("i1");
    });

    it("refuse de changer le vainqueur d'un match dont la suite est jouée, sans rien écrire", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      await service.saisirManche("m2", 1, duel(2, 0), admin);
      await service.saisirManche("m3", 1, duel(3, 0), admin);
      const manchesAvant = monde.lire.manches(1)[0]?.resultats.length;

      const erreur: unknown = await service
        .saisirManche("m1", 1, duel(1, 1, { raison: "litige" }), admin)
        .catch((e: unknown) => e);

      expect(erreur).toBeInstanceOf(ConflictException);
      expect(JSON.stringify((erreur as ConflictException).getResponse())).toContain(
        "RESULT_MISMATCH",
      );
      expect(monde.lire.manches(1)[0]?.resultats).toHaveLength(manchesAvant ?? -1);
      expect(monde.lire.inscriptions(3)).toContain("i1");
    });

    it("nomme le match en cause dans le refus", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      await service.saisirManche("m2", 1, duel(2, 0), admin);
      await service.saisirManche("m3", 1, duel(3, 0), admin);

      const erreur: unknown = await service
        .saisirManche("m1", 1, duel(1, 1, { raison: "litige" }), admin)
        .catch((e: unknown) => e);

      expect(JSON.stringify((erreur as ConflictException).getResponse())).toContain(
        "Match d'ordre 3",
      );
    });
  });

  describe("corrections d'un BO3", () => {
    beforeEach(() => {
      monter({
        format: "SINGLE_ELIMINATION",
        participants: 4,
        config: { bestOf: { defaut: 3 } },
      });
    });

    it("refuse une correction qui décide le match avant une manche déjà jouée", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      await service.saisirManche("m1", 2, duel(1, 1), admin);
      await service.saisirManche("m1", 3, duel(1, 1), admin);

      // La manche 2 passe à une victoire de s0 : 2-0, la manche 3 n'aurait pas dû être jouée.
      await expect(
        service.saisirManche("m1", 2, duel(1, 0, { raison: "erreur de saisie" }), admin),
      ).rejects.toThrow("avant la manche 3");
    });
  });

  // =====================================================================================
  describe("manches nulles", () => {
    it("est refusée en élimination", async () => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4 });

      const erreur: unknown = await service
        .saisirManche("m1", 1, duel(1, "nul"), admin)
        .catch((e: unknown) => e);

      expect(erreur).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify((erreur as BadRequestException).getResponse())).toContain(
        "MANCHE_NULLE_INTERDITE",
      );
    });

    it("clôt un match de poules en BO1 sur un nul, sans rien faire avancer", async () => {
      monter({ format: "GROUP_STAGE", participants: 4, config: { poules: 1 } });

      const resultat = await service.saisirManche("m1", 1, duel(1, "nul"), admin);

      expect(resultat.match).toMatchObject({
        statut: "COMPLETED",
        termine: true,
        nul: true,
        vainqueurId: null,
      });
      expect(resultat.avance).toStrictEqual([]);
      expect(monde.lire.participants(1).map((p) => [p.score, p.placement])).toStrictEqual([
        [0, 1],
        [0, 1],
      ]);
    });
  });

  // =====================================================================================
  describe("formats sans arbre", () => {
    it("poules : un résultat ne déplace personne", async () => {
      monter({ format: "GROUP_STAGE", participants: 4, config: { poules: 1 } });

      const resultat = await service.saisirManche("m1", 1, duel(1, 0), admin);

      expect(resultat.match.termine).toBe(true);
      expect(resultat.avance).toStrictEqual([]);
      expect(monde.prisma.matchParticipant.update).toHaveBeenCalledTimes(2);
    });

    it("FFA : le lobby n'est terminé qu'après toutes ses manches, sans vainqueur de match", async () => {
      monter({
        format: "FFA",
        participants: 4,
        config: { tailleLobby: 4, manches: 2, pointsPlacement: [10, 6, 3, 1] },
      });
      const lobby = (places: number[]): SaisirMancheInput => ({
        resultats: places.map((placement, slot) => ({ participantId: `m1-s${slot}`, placement })),
        statistiques: [],
      });

      const premiere = await service.saisirManche("m1", 1, lobby([1, 2, 3, 4]), admin);
      expect(premiere.match).toMatchObject({ statut: "LIVE", termine: false });

      const seconde = await service.saisirManche("m1", 2, lobby([2, 1, 3, 4]), admin);
      expect(seconde.match).toMatchObject({
        statut: "COMPLETED",
        termine: true,
        vainqueurId: null,
      });
      expect(seconde.match.victoires).toStrictEqual({
        "m1-s0": 1,
        "m1-s1": 1,
        "m1-s2": 0,
        "m1-s3": 0,
      });
    });

    it("FFA : accepte des ex aequo cohérents, refuse les autres", async () => {
      monter({
        format: "FFA",
        participants: 4,
        config: { tailleLobby: 4, manches: 1, pointsPlacement: [10, 6, 3, 1] },
      });
      const lobby = (places: number[]): SaisirMancheInput => ({
        resultats: places.map((placement, slot) => ({ participantId: `m1-s${slot}`, placement })),
        statistiques: [],
      });

      await expect(
        service.saisirManche("m1", 1, lobby([1, 1, 2, 3]), admin),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.saisirManche("m1", 1, lobby([1, 2, 2, 4]), admin),
      ).resolves.toBeDefined();
    });
  });

  // =====================================================================================
  describe("statistiques du jeu", () => {
    const definitions = [
      {
        id: "d-carte",
        cle: "carte",
        libelle: "Carte",
        type: "LISTE" as const,
        options: ["Marais", "Canyon"],
      },
      {
        id: "d-kills",
        cle: "eliminations",
        libelle: "Éliminations",
        type: "ENTIER" as const,
        options: null,
      },
      { id: "d-mvp", cle: "mvp", libelle: "MVP", type: "JOUEUR" as const, options: null },
    ];

    beforeEach(() => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4, definitions });
    });

    it("enregistre les statistiques de la manche et celles de chaque participant", async () => {
      await service.saisirManche(
        "m1",
        1,
        duel(1, 0, {
          statistiques: [
            { cle: "carte", valeur: "Marais" },
            { cle: "eliminations", valeur: 7, participantId: "m1-s0" },
            { cle: "mvp", valeur: "j-i1" },
          ],
        }),
        admin,
      );

      const [manche] = monde.lire.manches(1);
      expect(manche?.statistiques).toHaveLength(3);
      expect(manche?.statistiques).toContainEqual(
        expect.objectContaining({
          definitionId: "d-kills",
          inscriptionId: "i1",
          joueurId: "j-i1",
          valeur: 7,
        }),
      );
      expect(manche?.statistiques).toContainEqual(
        expect.objectContaining({ definitionId: "d-carte", inscriptionId: null, valeur: "Marais" }),
      );
    });

    it("refuse une statistique que le jeu ne relève pas, sans rien écrire", async () => {
      const erreur: unknown = await service
        .saisirManche(
          "m1",
          1,
          duel(1, 0, { statistiques: [{ cle: "soigneurs", valeur: 3 }] }),
          admin,
        )
        .catch((e: unknown) => e);

      expect(erreur).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify((erreur as BadRequestException).getResponse())).toContain(
        "STATISTIQUE_INCONNUE",
      );
      expect(monde.lire.manches(1)).toHaveLength(0);
      expect(monde.lire.match(1)?.statut).toBe("SCHEDULED");
    });

    it("refuse un MVP qui ne joue pas ce match", async () => {
      await expect(
        service.saisirManche(
          "m1",
          1,
          duel(1, 0, { statistiques: [{ cle: "mvp", valeur: "j-i2" }] }),
          admin,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("remplace les statistiques de la manche à la correction", async () => {
      await service.saisirManche(
        "m1",
        1,
        duel(1, 0, { statistiques: [{ cle: "carte", valeur: "Marais" }] }),
        admin,
      );

      await service.saisirManche(
        "m1",
        1,
        duel(1, 0, {
          statistiques: [{ cle: "carte", valeur: "Canyon" }],
          raison: "mauvaise carte",
        }),
        admin,
      );

      const [manche] = monde.lire.manches(1);
      expect(manche?.statistiques).toHaveLength(1);
      expect(manche?.statistiques[0]?.valeur).toBe("Canyon");
    });
  });

  // =====================================================================================
  describe("ce qu'on peut saisir", () => {
    it("répond 404 pour un match inconnu", async () => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4 });

      await expect(service.saisirManche("nope", 1, duel(1, 0), admin)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it("refuse quand l'étape n'est pas en cours", async () => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4, etapeStatut: "UPCOMING" });

      await expect(service.saisirManche("m1", 1, duel(1, 0), admin)).rejects.toThrow(
        "lancez-la avant",
      );
    });

    it.each(["COMPLETED", "ARCHIVED"])("refuse quand le tournoi est %s", async (tournoiStatut) => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4, tournoiStatut });

      await expect(service.saisirManche("m1", 1, duel(1, 0), admin)).rejects.toThrow("terminé");
    });

    it("refuse un match dont les participants ne sont pas encore connus", async () => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4 });

      await expect(service.saisirManche("m3", 1, duel(3, 0), admin)).rejects.toThrow(
        "pas encore tous ses participants",
      );
    });

    it("refuse l'exempt d'une ronde suisse : il n'y a rien à jouer", async () => {
      monter({ format: "SWISS", participants: 5 });
      // L'exempt est le dernier match de la ronde : un match à un seul participant.
      const exempt = monde.lire.nbMatchs;
      expect(monde.lire.participants(exempt)).toHaveLength(1);

      await expect(
        service.saisirManche(
          `m${exempt}`,
          1,
          {
            resultats: [
              { participantId: `m${exempt}-s0`, placement: 1 },
              { participantId: `m${exempt}-s1`, placement: 2 },
            ],
            statistiques: [],
          },
          admin,
        ),
      ).rejects.toThrow("exempt");
    });

    it("refuse un participant qui ne joue pas ce match, sans rien écrire", async () => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4 });

      await expect(
        service.saisirManche(
          "m1",
          1,
          {
            resultats: [
              { participantId: "m1-s0", placement: 1 },
              { participantId: "m2-s0", placement: 2 },
            ],
            statistiques: [],
          },
          admin,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(monde.lire.manches(1)).toHaveLength(0);
    });

    it("verrouille le tournoi avant de lire le match", async () => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4 });
      const ordre: string[] = [];
      monde.prisma.$queryRaw.mockImplementation(() => {
        ordre.push("verrou");
        return Promise.resolve([{ id: "t1" }]);
      });
      const lecture = monde.prisma.match.findUnique.getMockImplementation();
      monde.prisma.match.findUnique.mockImplementation(
        (args: { where: { id: string }; select?: unknown }) => {
          ordre.push(args.select ? "apercu" : "match complet");
          return lecture?.(args) ?? Promise.resolve(null);
        },
      );

      await service.saisirManche("m1", 1, duel(1, 0), admin);

      expect(ordre.slice(0, 3)).toStrictEqual(["apercu", "verrou", "match complet"]);
    });

    it("ouvre une transaction avec un délai assez long", async () => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4 });

      await service.saisirManche("m1", 1, duel(1, 0), admin);

      expect(monde.prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        timeout: 30_000,
      });
    });
  });

  // =====================================================================================
  describe("l'événement MatchResultRecorded", () => {
    beforeEach(() => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4 });
    });

    it("part une fois par saisie, avec l'auteur et la source", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);

      expect(bus.emitMatchResultRecorded).toHaveBeenCalledOnce();
      expect(bus.emitMatchResultRecorded).toHaveBeenCalledWith({
        matchId: "m1",
        tournamentId: "t1",
        authorUserId: "u-admin",
        isCorrection: false,
        source: "manual",
      });
    });

    it("une correction en émet un nouveau, marqué comme tel, avec sa raison", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      await service.saisirManche("m1", 1, duel(1, 1, { raison: "litige" }), admin);

      expect(bus.emitMatchResultRecorded).toHaveBeenCalledTimes(2);
      expect(bus.emitMatchResultRecorded).toHaveBeenLastCalledWith(
        expect.objectContaining({ isCorrection: true, correctionReason: "litige" }),
      );
    });

    it("ne part pas quand la saisie est refusée", async () => {
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      bus.emitMatchResultRecorded.mockClear();

      await service.saisirManche("m1", 2, duel(1, 0), admin).catch(() => undefined);
      await service.saisirManche("m1", 1, duel(1, 1), admin).catch(() => undefined);

      expect(bus.emitMatchResultRecorded).not.toHaveBeenCalled();
    });

    it("part après la transaction, pas dedans", async () => {
      const ordre: string[] = [];
      monde.prisma.$transaction.mockImplementation(async (travail: (tx: unknown) => unknown) => {
        const resultat = await travail(monde.prisma);
        ordre.push("transaction terminée");
        return resultat;
      });
      bus.emitMatchResultRecorded.mockImplementation(() => {
        ordre.push("événement");
        return "evt";
      });

      await service.saisirManche("m1", 1, duel(1, 0), admin);

      expect(ordre).toStrictEqual(["transaction terminée", "événement"]);
    });

    it("n'empêche pas la saisie d'aboutir quand l'émission échoue : le résultat est déjà enregistré", async () => {
      bus.emitMatchResultRecorded.mockImplementation(() => {
        throw new Error("bus en panne");
      });

      await expect(service.saisirManche("m1", 1, duel(1, 0), admin)).resolves.toBeDefined();
      expect(monde.lire.manches(1)).toHaveLength(1);
    });
  });

  // =====================================================================================
  describe("getMatch", () => {
    beforeEach(() => {
      monter({ format: "SINGLE_ELIMINATION", participants: 4 });
    });

    it("répond 404 quand le tournoi est invisible pour l'appelant", async () => {
      tournoiService.getTournoiById.mockResolvedValue(null);

      await expect(service.getMatch("m1")).rejects.toBeInstanceOf(NotFoundException);
    });

    it("répond 404 pour un match inconnu", async () => {
      await expect(service.getMatch("nope")).rejects.toBeInstanceOf(NotFoundException);
    });

    it("rend le match, ses participants et le joueur de chacun", async () => {
      tournoiService.getTournoiById.mockResolvedValue({ id: "t1" });

      const match = await service.getMatch("m1");

      expect(match).toMatchObject({ id: "m1", ordre: 1, bestOf: 1, statut: "SCHEDULED" });
      expect(match.participants.map((p) => p.joueur?.pseudo)).toStrictEqual(["i1", "i4"]);
      expect(match.manches).toStrictEqual([]);
    });

    it("rend chaque manche dans sa dernière version", async () => {
      tournoiService.getTournoiById.mockResolvedValue({ id: "t1" });
      await service.saisirManche("m1", 1, duel(1, 0), admin);
      await service.saisirManche("m1", 1, duel(1, 1, { raison: "litige" }), admin);

      const match = await service.getMatch("m1");

      expect(match.manches).toHaveLength(1);
      expect(match.manches[0]).toMatchObject({ numero: 1, version: 2 });
      expect(match.manches[0]?.resultats.map((r) => [r.participantId, r.placement])).toStrictEqual([
        ["m1-s0", 2],
        ["m1-s1", 1],
      ]);
    });

    it("transmet l'utilisateur à la règle de visibilité du tournoi", async () => {
      tournoiService.getTournoiById.mockResolvedValue({ id: "t1" });

      await service.getMatch("m1", admin);

      expect(tournoiService.getTournoiById).toHaveBeenCalledWith("t1", admin);
    });
  });
});
