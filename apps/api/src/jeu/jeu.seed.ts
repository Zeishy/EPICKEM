// Jeux de démonstration (#19). Ce fichier est aussi exécuté tel quel par `src/seed.ts`,
// avec le support TypeScript natif de Node : il n'a donc aucun import relatif, et seulement
// des imports de types. Les jeux sont fictifs, sans référence à un éditeur ou à une marque.
import type { Prisma, PrismaClient } from "@prisma/client";

type TypeStatistique = "LISTE" | "ENTIER" | "BOOLEEN" | "JOUEUR";

export interface StatistiqueDemo {
  cle: string;
  libelle: string;
  type: TypeStatistique;
  /** Choix, pour le type LISTE uniquement. */
  options?: string[];
}

export interface JeuDemo {
  slug: string;
  nom: string;
  editeur: string | null;
  statistiques: StatistiqueDemo[];
}

/**
 * Trois formats de jeu, pour que les trois moteurs de tournoi aient de quoi tourner :
 * une équipe contre une autre (5v5), une course où tout le monde s'affronte (FFA),
 * un duel (1v1).
 */
export const JEUX_DEMO: readonly JeuDemo[] = [
  {
    slug: "arene-5v5",
    nom: "Arène 5v5",
    editeur: "Atelier Démo",
    statistiques: [
      {
        cle: "personnage",
        libelle: "Personnage joué",
        type: "LISTE",
        options: ["Aegis", "Brume", "Cendre", "Dryade", "Éclipse", "Faucon", "Golem", "Havre"],
      },
      {
        cle: "carte",
        libelle: "Carte",
        type: "LISTE",
        options: ["Citadelle", "Marais", "Canyon"],
      },
      { cle: "eliminations", libelle: "Éliminations", type: "ENTIER" },
      { cle: "morts", libelle: "Morts", type: "ENTIER" },
      { cle: "assistances", libelle: "Assistances", type: "ENTIER" },
      { cle: "premier_sang", libelle: "Premier sang", type: "BOOLEEN" },
      { cle: "mvp", libelle: "Joueur le plus décisif (MVP)", type: "JOUEUR" },
    ],
  },
  {
    slug: "circuit-turbo",
    nom: "Circuit Turbo",
    editeur: "Atelier Démo",
    statistiques: [
      {
        cle: "vehicule",
        libelle: "Véhicule",
        type: "LISTE",
        options: ["Bolide", "Buggy", "Moto", "Camion"],
      },
      {
        cle: "circuit",
        libelle: "Circuit",
        type: "LISTE",
        options: ["Littoral", "Désert", "Montagne", "Ville"],
      },
      { cle: "tours_rapides", libelle: "Tours les plus rapides", type: "ENTIER" },
      { cle: "meilleur_tour_ms", libelle: "Meilleur tour (millisecondes)", type: "ENTIER" },
      { cle: "pole_position", libelle: "Pole position", type: "BOOLEEN" },
      { cle: "abandon", libelle: "Abandon", type: "BOOLEEN" },
    ],
  },
  {
    slug: "echecs",
    nom: "Échecs",
    editeur: null,
    statistiques: [
      {
        cle: "ouverture",
        libelle: "Ouverture",
        type: "LISTE",
        options: [
          "Sicilienne",
          "Française",
          "Italienne",
          "Espagnole",
          "Gambit-dame",
          "Anglaise",
          "Autre",
        ],
      },
      { cle: "nombre_coups", libelle: "Nombre de coups", type: "ENTIER" },
      { cle: "victoire_par_abandon", libelle: "Victoire par abandon", type: "BOOLEEN" },
      { cle: "joueur_blancs", libelle: "Joueur des blancs", type: "JOUEUR" },
    ],
  },
];

export interface ResumeSeedJeux {
  jeux: number;
  statistiques: number;
}

/**
 * Charge les jeux de démonstration. Idempotent : on peut la relancer autant de fois qu'on veut.
 * Un jeu se retrouve par son slug, une statistique par sa clé au sein du jeu ; si elles existent
 * déjà, leur nom, leur libellé et leurs choix sont remis à jour.
 *
 * Le type d'une statistique existante n'est volontairement pas modifié : des valeurs déjà
 * relevées y seraient rattachées.
 */
export async function seedJeuxDemo(
  prisma: Pick<PrismaClient, "jeu" | "statistiqueDefinition">,
): Promise<ResumeSeedJeux> {
  let statistiques = 0;

  for (const demo of JEUX_DEMO) {
    const jeu = await prisma.jeu.upsert({
      where: { slug: demo.slug },
      create: { slug: demo.slug, nom: demo.nom, editeur: demo.editeur },
      update: { nom: demo.nom, editeur: demo.editeur },
    });

    for (const stat of demo.statistiques) {
      const options: Prisma.InputJsonValue | undefined = stat.options;
      await prisma.statistiqueDefinition.upsert({
        where: { jeuId_cle: { jeuId: jeu.id, cle: stat.cle } },
        create: {
          jeuId: jeu.id,
          cle: stat.cle,
          libelle: stat.libelle,
          type: stat.type,
          options,
        },
        update: { libelle: stat.libelle, options },
      });
      statistiques += 1;
    }
  }

  return { jeux: JEUX_DEMO.length, statistiques };
}
