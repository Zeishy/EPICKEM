// Données de démonstration de l'API, lancées par `pnpm db:seed` (et par l'installation en une
// commande). Chaque domaine ajoute ici son chargement ; tous doivent rester idempotents.
// Exécuté directement par Node (support TypeScript natif) : imports relatifs en `.ts`.
import { PrismaClient } from "@prisma/client";
import { seedJeuxDemo } from "./jeu/jeu.seed.ts";

const prisma = new PrismaClient();

try {
  const jeux = await seedJeuxDemo(prisma);
  console.log(`Jeux de démonstration : ${jeux.jeux} jeux, ${jeux.statistiques} statistiques`);
} catch (error) {
  console.error("Le seed de l'API a échoué.", error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
