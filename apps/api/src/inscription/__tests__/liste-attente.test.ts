import { describe, expect, it, vi } from "vitest";
import { InscriptionStatut } from "@prisma/client";
import type { Prisma } from "@prisma/client";
import type { PrismaService } from "../../common/prisma/index.js";
import {
  placeDisponible,
  promouvoirApresChangementDePlaces,
  promouvoirListeAttente,
  verrouillerTournoi,
} from "../liste-attente.js";

function makeTx() {
  return {
    $queryRaw: vi.fn(),
    tournoi: { findUnique: vi.fn() },
    inscription: { count: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  };
}
type Tx = ReturnType<typeof makeTx>;
const comme = (tx: Tx) => tx as unknown as Prisma.TransactionClient;

describe("verrouillerTournoi", () => {
  it("renvoie null sans lire le tournoi quand la ligne n'existe pas", async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([]);

    await expect(verrouillerTournoi(comme(tx), "nope")).resolves.toBeNull();
    expect(tx.tournoi.findUnique).not.toHaveBeenCalled();
  });

  it("verrouille puis lit le tournoi, dans cet ordre", async () => {
    const tx = makeTx();
    const ordre: string[] = [];
    tx.$queryRaw.mockImplementation(() => {
      ordre.push("verrou");
      return Promise.resolve([{ id: "t1" }]);
    });
    tx.tournoi.findUnique.mockImplementation(() => {
      ordre.push("lecture");
      return Promise.resolve({ id: "t1", places: 8 });
    });

    await expect(verrouillerTournoi(comme(tx), "t1")).resolves.toMatchObject({ places: 8 });
    expect(ordre).toStrictEqual(["verrou", "lecture"]);
  });

  it("pose bien un FOR UPDATE", async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([]);

    await verrouillerTournoi(comme(tx), "t1");

    const requete = (tx.$queryRaw.mock.calls[0]?.[0] as readonly string[]).join("");
    expect(requete).toContain("FOR UPDATE");
    expect(requete).toContain('"tournois"');
  });
});

describe("placeDisponible", () => {
  it("est toujours vrai sans limite, sans interroger la base", async () => {
    const tx = makeTx();

    await expect(placeDisponible(comme(tx), "t1", null)).resolves.toBe(true);
    expect(tx.inscription.count).not.toHaveBeenCalled();
  });

  it.each([
    [7, 8, true],
    [8, 8, false],
    [9, 8, false],
  ])("avec %i confirmés pour %i places : %s", async (confirmes, places, attendu) => {
    const tx = makeTx();
    tx.inscription.count.mockResolvedValue(confirmes);

    await expect(placeDisponible(comme(tx), "t1", places)).resolves.toBe(attendu);
    expect(tx.inscription.count).toHaveBeenCalledWith({
      where: { tournoiId: "t1", statut: InscriptionStatut.CONFIRMED },
    });
  });
});

describe("promouvoirListeAttente", () => {
  it("ne fait rien quand il n'y a pas de place libre", async () => {
    const tx = makeTx();
    tx.inscription.count.mockResolvedValue(8);

    await expect(promouvoirListeAttente(comme(tx), "t1", 8)).resolves.toStrictEqual([]);
    expect(tx.inscription.findMany).not.toHaveBeenCalled();
  });

  it("promeut autant de personnes qu'il y a de places libres, dans l'ordre d'arrivée", async () => {
    const tx = makeTx();
    tx.inscription.count.mockResolvedValue(6);
    tx.inscription.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }]);

    const promus = await promouvoirListeAttente(comme(tx), "t1", 8);

    expect(promus).toStrictEqual(["a", "b"]);
    expect(tx.inscription.findMany).toHaveBeenCalledWith({
      where: { tournoiId: "t1", statut: InscriptionStatut.WAITLISTED },
      orderBy: [{ inscritAt: "asc" }, { id: "asc" }],
      take: 2,
      select: { id: true },
    });
    expect(tx.inscription.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["a", "b"] } },
      data: { statut: InscriptionStatut.CONFIRMED },
    });
  });

  it("promeut toute la liste d'attente quand la limite disparaît", async () => {
    const tx = makeTx();
    tx.inscription.count.mockResolvedValue(8);
    tx.inscription.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }, { id: "c" }]);

    await expect(promouvoirListeAttente(comme(tx), "t1", null)).resolves.toHaveLength(3);
    expect(tx.inscription.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: undefined }) as unknown,
    );
  });

  it("n'écrit rien quand la liste d'attente est vide", async () => {
    const tx = makeTx();
    tx.inscription.count.mockResolvedValue(2);
    tx.inscription.findMany.mockResolvedValue([]);

    await expect(promouvoirListeAttente(comme(tx), "t1", 8)).resolves.toStrictEqual([]);
    expect(tx.inscription.updateMany).not.toHaveBeenCalled();
  });
});

describe("promouvoirApresChangementDePlaces", () => {
  it("promeut avec le nombre de places lu sous verrou, dans sa propre transaction", async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([{ id: "t1" }]);
    tx.tournoi.findUnique.mockResolvedValue({ id: "t1", places: 10 });
    tx.inscription.count.mockResolvedValue(8);
    tx.inscription.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }]);
    const prisma = { $transaction: vi.fn((travail: (t: Tx) => unknown) => travail(tx)) };

    const promus = await promouvoirApresChangementDePlaces(
      prisma as unknown as PrismaService,
      "t1",
    );

    expect(promus).toStrictEqual(["a", "b"]);
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.inscription.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 2 }) as unknown,
    );
  });

  it("ne fait rien pour un tournoi qui a disparu", async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValue([]);
    const prisma = { $transaction: vi.fn((travail: (t: Tx) => unknown) => travail(tx)) };

    await expect(
      promouvoirApresChangementDePlaces(prisma as unknown as PrismaService, "t1"),
    ).resolves.toStrictEqual([]);
  });
});
