import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Réécrit les liens relatifs qui sortent du site (code source, schéma Prisma, fixtures…) en liens
 * vers GitHub.
 *
 * Les pages de `docs/` pointent vers les fichiers du dépôt avec des chemins relatifs
 * (`../../packages/engine/src/seeding.ts`). Ces liens marchent quand on lit la doc sur GitHub,
 * mais pas sur le site publié, qui ne contient que les pages. Sans ce plugin, Docusaurus copierait
 * ces fichiers comme pièces jointes ou signalerait un lien cassé.
 *
 * Les liens entre pages du site (`.md`, `.mdx` sous `docs/`) ne sont pas touchés : Docusaurus les
 * convertit lui-même en liens vers les pages.
 */
export interface RemarkLiensDepotOptions {
  /** Racine du dépôt, pour calculer le chemin des fichiers sur GitHub. */
  repoRoot: string;
  /** Dossier des pages du site : les liens qui y restent ne sont pas réécrits. */
  docsRoot: string;
  /** Préfixe des liens GitHub, par exemple `https://github.com/org/depot/blob/main`. */
  blobUrl: string;
}

interface Node {
  type: string;
  url?: string;
  children?: Node[];
}

interface VFile {
  path?: string;
}

const LIEN_ABSOLU = /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i;
const PAGE = /\.mdx?$/i;

export default function remarkLiensDepot(options: RemarkLiensDepotOptions) {
  const { repoRoot, docsRoot, blobUrl } = options;

  function reecrire(url: string, fichier: string): string {
    if (LIEN_ABSOLU.test(url)) return url;

    const [chemin = "", ancre] = url.split("#", 2);
    if (chemin === "") return url;

    const cible = path.resolve(path.dirname(fichier), decodeURI(chemin));
    const dansLeSite = !path.relative(docsRoot, cible).startsWith("..");
    if (dansLeSite && PAGE.test(cible)) return url;
    // Lien vers un dossier du site (`adr/`) : on vise sa page d'accueil, son README.
    if (dansLeSite && existsSync(path.join(cible, "README.md"))) {
      const readme = path.relative(path.dirname(fichier), path.join(cible, "README.md"));
      return readme.split(path.sep).join("/") + (ancre === undefined ? "" : `#${ancre}`);
    }

    const relatif = path.relative(repoRoot, cible).split(path.sep).join("/");
    if (relatif.startsWith("..")) return url;
    return `${blobUrl}/${encodeURI(relatif)}${ancre === undefined ? "" : `#${ancre}`}`;
  }

  function parcourir(node: Node, fichier: string): void {
    if ((node.type === "link" || node.type === "definition") && node.url !== undefined) {
      node.url = reecrire(node.url, fichier);
    }
    for (const enfant of node.children ?? []) parcourir(enfant, fichier);
  }

  return (arbre: Node, file: VFile): void => {
    if (file.path !== undefined) parcourir(arbre, file.path);
  };
}
