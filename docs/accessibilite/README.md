# Accessibilité

Toute interface d'EPICKEM vise le niveau **WCAG 2.2 AA**, sur le web comme sur le mobile.

## Engagements

- **Clavier** : tout se fait sans souris, avec un focus toujours visible.
- **Lecteur d'écran** : structure en landmarks, un seul titre `h1` par page, composants interactifs avec les bons rôles ARIA (Radix sur le web).
- **Contrastes** : au moins 4,5:1 pour le texte et 3:1 pour les composants.
- **Couleur jamais seule** : victoire, défaite, bonne ou mauvaise réponse sont toujours doublées d'une icône ou d'un texte.
- **Animations** : jamais indispensables, réduites quand `prefers-reduced-motion` est activé.

## Déjà en place

Le socle du front web (#16) pose les landmarks, le lien d'évitement, le focus après chaque navigation et des tests axe-core sur chaque page. Le détail est dans le [README du front web](../../apps/web/README.md#accessibilité-déjà-en-place).

La [charte graphique](../identite/README.md) (#11) fixe les contrastes : au moins 4,5:1 pour le texte et 3:1 pour les contours, dans les deux thèmes. Les [maquettes](../identite/README.md#maquettes) (#12) fixent l'ordre de tabulation de chaque écran et la vue alternative de l'arbre, en liste par tour.
