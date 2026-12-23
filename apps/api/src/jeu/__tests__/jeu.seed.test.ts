import { describe, expect, it, vi } from "vitest";
import { JEUX_DEMO, seedJeuxDemo } from "../jeu.seed.js";
import { CreateJeuInputSchema, CreateStatistiqueInputSchema } from "../jeu.schemas.js";

/** Prisma bouchonné, qui mémorise les upserts comme le ferait une base. */
function makePrisma() {
  let sequence = 0;
  const jeux = new Map<string, { id: string }>();
  const statistiques = new Map<string, unknown>();

  return {
    jeux,
    statistiques,
    client: {
      jeu: {
        upsert: vi.fn(({ where }: { where: { slug: string } }) => {
          const existant = jeux.get(where.slug) ?? { id: `jeu-${(sequence += 1)}` };
          jeux.set(where.slug, existant);
          return Promise.resolve(existant);
        }),
      },
      statistiqueDefinition: {
        upsert: vi.fn(({ where }: { where: { jeuId_cle: { jeuId: string; cle: string } } }) => {
          const cle = `${where.jeuId_cle.jeuId}/${where.jeuId_cle.cle}`;
          statistiques.set(cle, true);
          return Promise.resolve({});
        }),
      },
    },
  };
}

describe("JEUX_DEMO", () => {
  it("propose les trois formats attendus par l'issue : équipe 5v5, course FFA, duel 1v1", () => {
    expect(JEUX_DEMO.map((jeu) => jeu.slug)).toStrictEqual([
      "arene-5v5",
      "circuit-turbo",
      "echecs",
    ]);
  });

  it("ne contient que des jeux acceptés par les schémas de l'API", () => {
    for (const jeu of JEUX_DEMO) {
      expect(CreateJeuInputSchema.safeParse(jeu).success, jeu.slug).toBe(true);
      for (const stat of jeu.statistiques) {
        const result = CreateStatistiqueInputSchema.safeParse(stat);
        expect(result.success, `${jeu.slug}/${stat.cle}`).toBe(true);
      }
    }
  });

  it("couvre les quatre types de statistique", () => {
    const types = new Set(JEUX_DEMO.flatMap((jeu) => jeu.statistiques.map((s) => s.type)));
    expect([...types].sort()).toStrictEqual(["BOOLEEN", "ENTIER", "JOUEUR", "LISTE"]);
  });

  it("n'a pas de clé en double au sein d'un jeu, ni de slug en double", () => {
    expect(new Set(JEUX_DEMO.map((j) => j.slug)).size).toBe(JEUX_DEMO.length);
    for (const jeu of JEUX_DEMO) {
      const cles = jeu.statistiques.map((s) => s.cle);
      expect(new Set(cles).size, jeu.slug).toBe(cles.length);
    }
  });
});

describe("seedJeuxDemo", () => {
  it("charge les jeux et leurs statistiques", async () => {
    const { client } = makePrisma();
    const attendu = JEUX_DEMO.reduce((total, jeu) => total + jeu.statistiques.length, 0);

    const resume = await seedJeuxDemo(client as never);

    expect(resume).toStrictEqual({ jeux: 3, statistiques: attendu });
  });

  it("est idempotente : un second passage ne crée rien de plus", async () => {
    const base = makePrisma();

    await seedJeuxDemo(base.client as never);
    const jeuxApres1 = base.jeux.size;
    const statsApres1 = base.statistiques.size;
    await seedJeuxDemo(base.client as never);

    expect(base.jeux.size).toBe(jeuxApres1);
    expect(base.statistiques.size).toBe(statsApres1);
  });

  it("retrouve un jeu par son slug et une statistique par sa clé, et ne touche pas au type existant", async () => {
    const { client } = makePrisma();

    await seedJeuxDemo(client as never);

    const premierJeu = client.jeu.upsert.mock.calls[0]?.[0] as { where: unknown };
    expect(premierJeu.where).toStrictEqual({ slug: "arene-5v5" });

    const premiereStat = client.statistiqueDefinition.upsert.mock.calls[0]?.[0] as {
      where: unknown;
      update: Record<string, unknown>;
    };
    expect(premiereStat.where).toStrictEqual({ jeuId_cle: { jeuId: "jeu-1", cle: "personnage" } });
    expect(premiereStat.update).not.toHaveProperty("type");
  });
});
