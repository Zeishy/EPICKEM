import { InscriptionStatut } from "@prisma/client";
import type { Prisma, Tournoi } from "@prisma/client";
import type { PrismaService } from "../common/prisma/index.js";

/**
 * Places et liste d'attente d'un tournoi.
 *
 * Une place est prise par une inscription `CONFIRMED`. Une demande qui attend la validation de
 * l'admin (`PENDING`) n'en prend pas : tant qu'elle n'est pas acceptée, elle n'est pas un
 * participant. La liste d'attente (`WAITLISTED`) rassemble ceux qui sont acceptés mais n'ont pas
 * de place, dans l'ordre de leur demande (`inscritAt`, puis l'identifiant à égalité).
 *
 * Invariant : s'il y a quelqu'un en liste d'attente, le tournoi est complet. Trois gestes le
 * maintiennent : un désistement ou un refus libère une place, une hausse du nombre de places en
 * crée, et `promouvoirListeAttente` y fait entrer les suivants.
 */

/** Une transaction ou le client lui-même : `promouvoirListeAttente` sert aux deux. */
type Client = Prisma.TransactionClient;

/**
 * Verrouille la ligne du tournoi jusqu'à la fin de la transaction, et la renvoie.
 *
 * Sans verrou, deux inscriptions simultanées lisent « il reste une place », l'une et l'autre se
 * confirment, et le tournoi dépasse sa limite. Le verrou les met en file : la seconde voit le
 * résultat de la première. `null` si le tournoi n'existe pas.
 */
export async function verrouillerTournoi(tx: Client, tournoiId: string): Promise<Tournoi | null> {
  const lignes = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "tournois" WHERE "id" = ${tournoiId} FOR UPDATE
  `;
  if (lignes.length === 0) return null;
  return tx.tournoi.findUnique({ where: { id: tournoiId } });
}

/** Vrai quand une place est libre : le nombre de places est illimité, ou pas atteint. */
export async function placeDisponible(
  tx: Client,
  tournoiId: string,
  places: number | null,
): Promise<boolean> {
  if (places === null) return true;
  const confirmes = await tx.inscription.count({
    where: { tournoiId, statut: InscriptionStatut.CONFIRMED },
  });
  return confirmes < places;
}

/**
 * Confirme, dans l'ordre d'arrivée, autant d'inscrits de la liste d'attente qu'il y a de places
 * libres. Renvoie les inscriptions promues.
 *
 * À appeler dans une transaction qui détient le verrou du tournoi (`verrouillerTournoi`).
 */
export async function promouvoirListeAttente(
  tx: Client,
  tournoiId: string,
  places: number | null,
): Promise<string[]> {
  const confirmes = await tx.inscription.count({
    where: { tournoiId, statut: InscriptionStatut.CONFIRMED },
  });
  const libres = places === null ? undefined : places - confirmes;
  if (libres !== undefined && libres <= 0) return [];

  const suivants = await tx.inscription.findMany({
    where: { tournoiId, statut: InscriptionStatut.WAITLISTED },
    orderBy: [{ inscritAt: "asc" }, { id: "asc" }],
    take: libres,
    select: { id: true },
  });
  if (suivants.length === 0) return [];

  const ids = suivants.map((inscription) => inscription.id);
  await tx.inscription.updateMany({
    where: { id: { in: ids } },
    data: { statut: InscriptionStatut.CONFIRMED },
  });
  return ids;
}

/**
 * Après un changement du nombre de places : promeut ceux que la hausse fait entrer. Ouvre sa
 * propre transaction, pour les appelants (la modification d'un tournoi) qui n'en ont pas.
 */
export async function promouvoirApresChangementDePlaces(
  prisma: PrismaService,
  tournoiId: string,
): Promise<string[]> {
  return prisma.$transaction(async (tx) => {
    const tournoi = await verrouillerTournoi(tx, tournoiId);
    if (!tournoi) return [];
    return promouvoirListeAttente(tx, tournoiId, tournoi.places);
  });
}
