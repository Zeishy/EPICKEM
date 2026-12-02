import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import remarkLiensDepot from "./remark-liens-depot.ts";

const docsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(docsRoot, "..");
const blobUrl = "https://github.com/Zeishy/EPICKEM/blob/main";

/** Applique le plugin à un lien écrit dans `docs/<page>` et renvoie l'adresse obtenue. */
function lien(url: string, page = "technique/moteur-seeding-departage.md"): string | undefined {
  const node = { type: "link", url };
  const arbre = { type: "root", children: [{ type: "paragraph", children: [node] }] };
  remarkLiensDepot({ repoRoot, docsRoot, blobUrl })(arbre, { path: path.join(docsRoot, page) });
  return node.url;
}

describe("remarkLiensDepot", () => {
  it("envoie un fichier du dépôt vers GitHub", () => {
    expect(lien("../../packages/engine/src/seeding.ts")).toBe(
      `${blobUrl}/packages/engine/src/seeding.ts`,
    );
  });

  it("garde l'ancre d'un fichier du dépôt", () => {
    expect(lien("../../apps/web/README.md#accessibilité", "accessibilite/README.md")).toBe(
      `${blobUrl}/apps/web/README.md#accessibilité`,
    );
  });

  it("ne touche pas un lien vers une page du site", () => {
    expect(lien("modele-de-donnees-v1.md")).toBe("modele-de-donnees-v1.md");
    expect(lien("../adr/README.md#liste")).toBe("../adr/README.md#liste");
  });

  it("vise le README d'un dossier du site", () => {
    expect(lien("adr/", "README.md")).toBe("adr/README.md");
  });

  it("ne touche pas les liens absolus ni les ancres", () => {
    for (const url of ["https://start.gg", "mailto:a@example.test", "/EPICKEM/", "#section"]) {
      expect(lien(url)).toBe(url);
    }
  });

  it("ne sort pas du dépôt", () => {
    expect(lien("../../../ailleurs.md")).toBe("../../../ailleurs.md");
  });
});
