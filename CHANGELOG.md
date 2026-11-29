# Changelog

Toutes les évolutions notables du projet sont listées ici. Les versions suivent le [versionnage sémantique](https://semver.org/lang/fr/).

Ce fichier est généré par [release-please](https://github.com/googleapis/release-please) à partir des messages de commit : ne le modifiez pas à la main. Les changements pas encore publiés sont dans la PR de release ouverte sur `main`. Les sections Ajouté, Corrigé, Performances et Annulé reprennent les commits `feat`, `fix`, `perf` et `revert` ; les autres types n'y apparaissent pas.

## [0.0.0] - Fondations (M0, avant release-please)

Point de départ de la version 0.1.0. Ces entrées ont été écrites à la main.

### Ajouté

- Monorepo pnpm + Turborepo : `apps/` (api, web, mobile, simulator), `packages/` (engine, shared, connectors) et `docs/`.
- Fichiers du dépôt : README, guide de contribution, code de conduite, licence, modèles d'issue et de pull request.
- Qualité automatique : ESLint (dont l'accessibilité JSX), Prettier, hooks git (lint-staged, commitlint) et vérifications en CI.
- Pipeline CI : titre de PR, formatage, lint, types, tests et build, avec cache pnpm et Turborepo.
- Environnement de développement en une commande (`pnpm bootstrap`) : PostgreSQL et Redis dans Docker Compose, création du `.env`, installation, migrations et seed.
- Branche d'intégration `dev` : les pull requests ciblent `dev` (deux relectures), `main` ne reçoit que des livraisons depuis `dev`, contrôlées par le check « Source de la PR ».
- Journal des décisions d'architecture (`docs/adr/`) : modèle, ADR-001 stack technique, ADR-002 hébergement et déploiement, ADR-003 résultats comme source de vérité.
- Spike start.gg : note technique (accès, limites, données, conditions d'utilisation), requêtes types, script de capture et fixtures pseudonymisées de trois tournois (double élimination, ronde suisse, poule).
