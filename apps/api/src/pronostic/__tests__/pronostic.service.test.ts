import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library.js";
import { PronosticService } from "../pronostic.service.js";
import type { PrismaService } from "../../common/prisma/index.js";
import type { AuthUser } from "../../auth/auth.types.js";

const joueur: AuthUser = {
  id: "u1",
  email: "u1@epickem.test",
  pseudo: "u1",
  role: "UTILISATEUR",
};
const autre: AuthUser = { ...joueur, id: "u2" };
const admin: AuthUser = { ...joueur, id: "admin", role: "ADMIN" };

/** Un BO3 à venir. Les ID de participant (`mp-`) et d'inscription (`ins-`) sont différents. */
const unMatch = (surcharge: Record<string, unknown> = {}, etape: Record<string, unknown> = {}) => ({
  id: "m1",
  statut: "SCHEDULED",
  commenceAt: null,
  bestOf: 3,
  participants: [
    { id: "mp-a", slot: 0, inscriptionId: "ins-a" },
    { id: "mp-b", slot: 1, inscriptionId: "ins-b" },
  ],
  etape: {
    format: "SINGLE_ELIMINATION",
    modePronostic: null,
    tournoi: { visibilite: "PUBLIQUE", modePronostic: "MATCH" },
    ...etape,
  },
  ...surcharge,
});

const unPronostic = (surcharge: Record<string, unknown> = {}) => ({
  id: "p1",
  utilisateurId: "u1",
  statut: "SUBMITTED",
  match: unMatch(),
  participants: [
    { slot: 0, inscriptionId: "ins-a", score: 2, placement: 1 },
    { slot: 1, inscriptionId: "ins-b", score: 1, placement: 2 },
  ],
  ...surcharge,
});

const erreurPrisma = (code: string) =>
  new PrismaClientKnownRequestError("refusé", { code, clientVersion: "test" });

describe("PronosticService", () => {
  const prisma = {
    utilisateur: { findUnique: vi.fn() },
    match: { findUnique: vi.fn() },
    pronostic: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    pronosticParticipant: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
  };
  let service: PronosticService;

  beforeEach(() => {
    vi.resetAllMocks();
    prisma.$transaction.mockImplementation((action: (tx: typeof prisma) => unknown) =>
      action(prisma),
    );
    prisma.match.findUnique.mockResolvedValue(unMatch());
    prisma.pronostic.create.mockResolvedValue({ id: "p1" });
    prisma.pronostic.update.mockResolvedValue({ id: "p1" });
    prisma.pronostic.updateMany.mockResolvedValue({ count: 1 });
    prisma.pronostic.findMany.mockResolvedValue([]);
    service = new PronosticService(prisma as unknown as PrismaService);
  });

  /** Les données du premier appel d'écriture. */
  const donnees = (mock: typeof prisma.pronostic.create) =>
    (mock.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;

  describe("création", () => {
    const input = { matchId: "m1", gagnantPredictionId: "mp-b" };

    it("enregistre l'inscription des deux participants, pas l'ID de MatchParticipant", async () => {
      await service.createPronostic({ ...input, score: { "mp-a": 1, "mp-b": 2 } }, joueur);

      expect(donnees(prisma.pronostic.create)).toStrictEqual({
        utilisateurId: "u1",
        matchId: "m1",
        participants: {
          create: [
            { slot: 0, inscriptionId: "ins-a", score: 1, placement: 2 },
            { slot: 1, inscriptionId: "ins-b", score: 2, placement: 1 },
          ],
        },
      });
    });

    it("garde le vainqueur quand aucun score n'est donné", async () => {
      await service.createPronostic(input, joueur);

      expect(donnees(prisma.pronostic.create).participants).toStrictEqual({
        create: [
          { slot: 0, inscriptionId: "ins-a", score: null, placement: 2 },
          { slot: 1, inscriptionId: "ins-b", score: null, placement: 1 },
        ],
      });
    });

    it("enregistre un nul sans vainqueur, en poules", async () => {
      prisma.match.findUnique.mockResolvedValue(unMatch({}, { format: "GROUP_STAGE" }));

      await service.createPronostic({ matchId: "m1", gagnantPredictionId: null }, joueur);

      expect(donnees(prisma.pronostic.create).participants).toMatchObject({
        create: [{ placement: null }, { placement: null }],
      });
    });

    it("refuse en 400 un score impossible dans le BO du match", async () => {
      await expect(
        service.createPronostic({ ...input, score: { "mp-a": 0, "mp-b": 3 } }, joueur),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.pronostic.create).not.toHaveBeenCalled();
    });

    it.each(["LIVE", "COMPLETED", "FORFEIT", "DISQUALIFIED", "CANCELED"])(
      "refuse en 409 un match %s",
      async (statut) => {
        prisma.match.findUnique.mockResolvedValue(unMatch({ statut }));

        await expect(service.createPronostic(input, joueur)).rejects.toThrow(ConflictException);
      },
    );

    it("refuse en 409 un match dont l'heure est passée, même encore SCHEDULED", async () => {
      prisma.match.findUnique.mockResolvedValue(
        unMatch({ commenceAt: new Date(Date.now() - 1000) }),
      );

      await expect(service.createPronostic(input, joueur)).rejects.toThrow(ConflictException);
    });

    it("refuse en 409 tant qu'un participant n'est pas connu", async () => {
      prisma.match.findUnique.mockResolvedValue(
        unMatch({
          participants: [
            { id: "mp-a", slot: 0, inscriptionId: null },
            { id: "mp-b", slot: 1, inscriptionId: "ins-b" },
          ],
        }),
      );

      await expect(service.createPronostic(input, joueur)).rejects.toThrow(ConflictException);
    });

    it("refuse en 409 un lobby FFA", async () => {
      prisma.match.findUnique.mockResolvedValue(unMatch({}, { format: "FFA" }));

      await expect(service.createPronostic(input, joueur)).rejects.toThrow(ConflictException);
    });

    describe("mode de pronostic", () => {
      const modes = (etape: string | null, tournoi: string) =>
        prisma.match.findUnique.mockResolvedValue(
          unMatch(
            {},
            {
              modePronostic: etape,
              tournoi: { visibilite: "PUBLIQUE", modePronostic: tournoi },
            },
          ),
        );

      it.each([
        [null, "MATCH"],
        [null, "LES_DEUX"],
        ["MATCH", "ARBRE"],
        ["LES_DEUX", "ARBRE"],
      ])("accepte : étape %s, tournoi %s", async (etape, tournoi) => {
        modes(etape, tournoi);
        await expect(service.createPronostic(input, joueur)).resolves.toBeDefined();
      });

      it.each([
        [null, "ARBRE"],
        ["ARBRE", "MATCH"],
        ["ARBRE", "LES_DEUX"],
      ])("refuse en 409 : étape %s, tournoi %s", async (etape, tournoi) => {
        modes(etape, tournoi);
        await expect(service.createPronostic(input, joueur)).rejects.toThrow(ConflictException);
      });
    });

    it("cache en 404 le match d'un tournoi sur invitation, sauf à l'admin", async () => {
      prisma.match.findUnique.mockResolvedValue(
        unMatch({}, { tournoi: { visibilite: "INVITATION", modePronostic: "MATCH" } }),
      );

      await expect(service.createPronostic(input, joueur)).rejects.toThrow(NotFoundException);
      await expect(service.createPronostic(input, admin)).resolves.toBeDefined();
    });

    it("traduit un double envoi (P2002) en 409", async () => {
      prisma.pronostic.create.mockRejectedValue(erreurPrisma("P2002"));

      await expect(service.createPronostic(input, joueur)).rejects.toThrow(ConflictException);
    });
  });

  describe("modification", () => {
    beforeEach(() => {
      prisma.pronostic.findUnique.mockResolvedValue(unPronostic());
    });

    it("refuse en 403 le pronostic d'un autre", async () => {
      await expect(service.updatePronostic("p1", { score: null }, autre)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("l'accepte de l'auteur et de l'admin", async () => {
      await expect(service.updatePronostic("p1", { score: null }, joueur)).resolves.toBeDefined();
      await expect(service.updatePronostic("p1", { score: null }, admin)).resolves.toBeDefined();
    });

    it("remplace le vainqueur et le score", async () => {
      await service.updatePronostic(
        "p1",
        { gagnantPredictionId: "mp-b", score: { "mp-a": 0, "mp-b": 2 } },
        joueur,
      );

      expect(prisma.pronosticParticipant.deleteMany).toHaveBeenCalledWith({
        where: { pronosticId: "p1" },
      });
      expect(donnees(prisma.pronostic.update).participants).toStrictEqual({
        create: [
          { slot: 0, inscriptionId: "ins-a", score: 0, placement: 2 },
          { slot: 1, inscriptionId: "ins-b", score: 2, placement: 1 },
        ],
      });
    });

    it("garde le vainqueur quand seul le score change, et le retire avec `null`", async () => {
      await service.updatePronostic("p1", { score: null }, joueur);

      expect(donnees(prisma.pronostic.update).participants).toMatchObject({
        create: [
          { score: null, placement: 1 },
          { score: null, placement: 2 },
        ],
      });
    });

    it("refuse en 400 un nouveau vainqueur que l'ancien score contredit", async () => {
      await expect(
        service.updatePronostic("p1", { gagnantPredictionId: "mp-b" }, joueur),
      ).rejects.toThrow(BadRequestException);
    });

    it("redemande un vainqueur si les participants du match ont changé", async () => {
      prisma.pronostic.findUnique.mockResolvedValue(
        unPronostic({
          participants: [
            { slot: 0, inscriptionId: "ins-z", score: null, placement: 1 },
            { slot: 1, inscriptionId: "ins-b", score: null, placement: 2 },
          ],
        }),
      );

      await expect(service.updatePronostic("p1", { score: null }, joueur)).rejects.toThrow(
        BadRequestException,
      );
    });

    it.each(["LOCKED", "SCORED", "CANCELED"])("refuse en 409 un pronostic %s", async (statut) => {
      prisma.pronostic.findUnique.mockResolvedValue(unPronostic({ statut }));

      await expect(service.updatePronostic("p1", { score: null }, joueur)).rejects.toThrow(
        ConflictException,
      );
    });

    it("refuse en 409 un match commencé", async () => {
      prisma.pronostic.findUnique.mockResolvedValue(
        unPronostic({ match: unMatch({ statut: "LIVE" }) }),
      );

      await expect(service.updatePronostic("p1", { score: null }, joueur)).rejects.toThrow(
        ConflictException,
      );
    });

    it("refuse en 409, sans rien effacer, un verrouillage arrivé entre la lecture et l'écriture", async () => {
      prisma.pronostic.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.updatePronostic("p1", { score: null }, joueur)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.pronosticParticipant.deleteMany).not.toHaveBeenCalled();
    });

    it("répond 404 si le pronostic n'existe pas", async () => {
      prisma.pronostic.findUnique.mockResolvedValue(null);

      await expect(service.updatePronostic("p1", { score: null }, joueur)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("lecture", () => {
    const query = { skip: 0, take: 20 };
    const filtre = () =>
      (prisma.pronostic.findMany.mock.calls[0]?.[0] as { where: { AND: [unknown, unknown] } }).where
        .AND[1];

    it("ne filtre rien pour l'admin", async () => {
      await service.listPronostics(query, admin);
      expect(filtre()).toStrictEqual({});
    });

    it("montre ses pronostics à l'utilisateur, et ceux des matchs fermés de tournois publics", async () => {
      await service.listPronostics(query, joueur);
      expect(filtre()).toMatchObject({
        OR: [
          { utilisateurId: "u1" },
          {
            match: {
              NOT: { statut: "SCHEDULED" },
              etape: { tournoi: { visibilite: "PUBLIQUE" } },
            },
          },
        ],
      });
    });

    it("n'ajoute aucune condition d'auteur pour un visiteur", async () => {
      await service.listPronostics(query);
      expect((filtre() as { OR: unknown[] }).OR).toHaveLength(1);
      expect(JSON.stringify(filtre())).not.toContain("utilisateurId");
    });

    it("pagine et répond 404 pour un match ou un utilisateur inconnu", async () => {
      await service.listPronosticsForMatch("m1", { skip: 5, take: 10 }, joueur);
      expect(prisma.pronostic.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 5, take: 10 }),
      );

      prisma.match.findUnique.mockResolvedValue(null);
      prisma.utilisateur.findUnique.mockResolvedValue(null);
      await expect(service.listPronosticsForMatch("x", query)).rejects.toThrow(NotFoundException);
      await expect(service.listPronosticsForUtilisateur("x", query)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("administration", () => {
    it.each(["lockPronostic", "cancelPronostic"] as const)(
      "%s répond 409 si le statut ne le permet pas, 404 si le pronostic n'existe pas",
      async (methode) => {
        prisma.pronostic.updateMany.mockResolvedValue({ count: 0 });
        prisma.pronostic.findUnique.mockResolvedValue(unPronostic({ statut: "SCORED" }));
        await expect(service[methode]("p1")).rejects.toThrow(ConflictException);

        prisma.pronostic.findUnique.mockResolvedValue(null);
        await expect(service[methode]("p1")).rejects.toThrow(NotFoundException);
      },
    );

    it("ne supprime ni un pronostic verrouillé ni un pronostic évalué", async () => {
      prisma.pronostic.deleteMany.mockResolvedValue({ count: 0 });
      prisma.pronostic.findUnique.mockResolvedValue(unPronostic({ statut: "SCORED" }));

      await expect(service.deletePronostic("p1")).rejects.toThrow(ConflictException);
      expect(prisma.pronostic.deleteMany).toHaveBeenCalledWith({
        where: { id: "p1", statut: { in: ["SUBMITTED", "CANCELED"] } },
      });
    });
  });
});
