# Technique

Fonctionnement interne d'EPICKEM, pour les contributeurs.

- [Modèle de données v1](modele-de-donnees-v1.md) : entités, relations et contraintes du schéma Prisma.
- [Moteur : élimination simple](moteur-elimination-simple.md) : génération du tableau avec exempts, avancement et places finales.
- [Moteur : double élimination](moteur-double-elimination.md) : winner bracket, loser bracket, grande finale et reset.
- [Moteur : seeding et départage](moteur-seeding-departage.md) : attribution des seeds et classement d'une étape.
- [Moteur : poules](moteur-poules.md) : répartition en serpentin, calendrier de Berger et classement des poules.
- [Moteur : ronde suisse](moteur-ronde-suisse.md) : appariement par score sans rematch, exempts et Buchholz.
- [Moteur : FFA](moteur-ffa.md) : lobbies, manches, points de placement et classement cumulé.
- [Moteur : qualifications entre étapes](moteur-qualifications.md) : K premiers de chaque groupe, placement croisé et seeding issu du classement.
- [Moteur : barème des pronostics](moteur-bareme-pronostics.md) : points par bon vainqueur et score exact, croissants selon le tour, recalcul idempotent.

Les choix structurants (stack, hébergement, recalcul des résultats) sont expliqués dans les [décisions d'architecture](../adr/README.md).
