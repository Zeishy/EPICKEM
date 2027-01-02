/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Lu sur le disque : Vitest ne traite pas le CSS, un import ?raw y donne une chaîne vide.
const css = readFileSync(join(import.meta.dirname, "tokens.css"), "utf8");

/** Déclarations d'un bloc de tokens.css, repéré par son sélecteur exact. */
function declarations(selector: string): string[] {
  const start = css.indexOf(`${selector} {`);
  expect(start, `bloc ${selector} introuvable`).toBeGreaterThan(-1);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  return body
    .split(";")
    .map((line) => line.trim())
    .filter(Boolean);
}

describe("tokens.css", () => {
  it("la palette sombre est identique pour le choix explicite et pour la préférence système", () => {
    const chosen = declarations('[data-theme="dark"]');
    expect(chosen).toContain("color-scheme: dark");
    expect(declarations(':root:not([data-theme="light"])')).toEqual(chosen);
  });
});
