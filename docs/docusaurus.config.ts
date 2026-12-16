import path from "node:path";
import { fileURLToPath } from "node:url";
import type * as Preset from "@docusaurus/preset-classic";
import type { Config } from "@docusaurus/types";
import { themes as prismThemes } from "prism-react-renderer";
import remarkLiensDepot from "./plugins/remark-liens-depot.ts";

const DEPOT = "https://github.com/Zeishy/EPICKEM";
const docsRoot = path.dirname(fileURLToPath(import.meta.url));

const config: Config = {
  title: "EPICKEM",
  tagline: "Documentation du projet",

  // Publié sur GitHub Pages : https://zeishy.github.io/EPICKEM/
  url: "https://zeishy.github.io",
  baseUrl: "/EPICKEM/",
  organizationName: "Zeishy",
  projectName: "EPICKEM",
  trailingSlash: false,

  // Un lien cassé fait échouer le build, donc la CI.
  onBrokenLinks: "throw",
  onBrokenAnchors: "throw",

  i18n: { defaultLocale: "fr", locales: ["fr"] },

  markdown: {
    // Les .md sont lus en Markdown standard, pas en MDX : un `{` ou un `<` dans le texte ne casse
    // pas le build. Seuls les .mdx acceptent du JSX.
    format: "detect",
    mermaid: true,
    hooks: { onBrokenMarkdownLinks: "throw" },
  },
  themes: ["@docusaurus/theme-mermaid"],
  plugins: [
    // Le thème Mermaid importe la mise en page ELK, dépendance optionnelle et lourde qu'on
    // n'installe pas. Avec pnpm, webpack échoue à la résoudre : on la remplace par un module vide.
    () => ({
      name: "sans-mermaid-elk",
      configureWebpack: () => ({ resolve: { alias: { "@mermaid-js/layout-elk": false } } }),
    }),
  ],

  presets: [
    [
      "classic",
      {
        docs: {
          // Les pages restent rangées dans docs/, lisibles aussi sur GitHub.
          path: ".",
          include: [
            "README.md",
            "{utilisateur,technique,connecteurs,adr,accessibilite,identite}/**/*.{md,mdx}",
          ],
          routeBasePath: "/",
          // Garde le numéro des ADR dans leur adresse : /adr/001-stack-technique.
          numberPrefixParser: false,
          sidebarPath: "./sidebars.ts",
          // Le README d'une section est déjà le lien de sa catégorie : on ne le répète pas dedans.
          async sidebarItemsGenerator({ defaultSidebarItemsGenerator, ...args }) {
            const items = await defaultSidebarItemsGenerator(args);
            return items.filter((item) => !(item.type === "doc" && item.id.endsWith("/README")));
          },
          editUrl: `${DEPOT}/edit/dev/docs/`,
          showLastUpdateTime: false,
          beforeDefaultRemarkPlugins: [
            [
              remarkLiensDepot,
              { repoRoot: path.resolve(docsRoot, ".."), docsRoot, blobUrl: `${DEPOT}/blob/main` },
            ],
          ],
        },
        blog: false,
        pages: false,
        theme: { customCss: "./src/css/custom.css" },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    colorMode: { respectPrefersColorScheme: true },
    navbar: {
      title: "EPICKEM",
      items: [{ href: DEPOT, label: "GitHub", position: "right" }],
    },
    footer: {
      style: "dark",
      copyright: "EPICKEM, projet de fin d'études. Données de démonstration générées.",
    },
    docs: { sidebar: { hideable: true } },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
      additionalLanguages: ["bash", "json", "sql"],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
