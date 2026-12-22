# Documentation EPICKEM

Bienvenue dans la documentation d'EPICKEM. Les pages sont écrites en Markdown dans le dossier [`docs/`](https://github.com/Zeishy/EPICKEM/tree/dev/docs) du dépôt et publiées sur ce site à chaque livraison sur `main`.

| Section                                   | Pour qui               | Contenu                                                            |
| ----------------------------------------- | ---------------------- | ------------------------------------------------------------------ |
| [Utilisateur](utilisateur/README.md)      | Joueurs, organisateurs | Prise en main de l'application, fonctionnalité par fonctionnalité  |
| [Technique](technique/README.md)          | Contributeurs          | Modèle de données, moteur de tournois, fonctionnement interne      |
| [Connecteurs](connecteurs/README.md)      | Contributeurs          | Sources externes de tournois (start.gg) : accès, limites, données  |
| [Décisions d'architecture](adr/README.md) | Contributeurs, jury    | Contexte, options, choix retenu et conséquences de chaque décision |
| [Accessibilité](accessibilite/README.md)  | Tout le monde          | Engagements WCAG 2.2 AA et ce qui est déjà en place                |
| [Identité](identite/README.md)            | Tout le monde          | Charte graphique, logo et design tokens                            |

## Contribuer à la documentation

- **Une page par sujet**, dans le dossier de sa section. Le titre de la page est son premier titre `#`.
- **Markdown standard** (`.md`) : il s'affiche aussi bien sur GitHub que sur le site. Les diagrammes en bloc `mermaid` sont dessinés sur le site.
- **Liens relatifs** : vers une autre page (`../adr/README.md`) ou vers un fichier du dépôt (`../../packages/engine/src/seeding.ts`). Sur le site, les seconds pointent vers GitHub.
- **Tester en local** : `pnpm --filter @epickem/docs start` ouvre le site sur le port 3100. Un lien cassé fait échouer `pnpm build`, donc la CI.
