# Identité

EPICKEM Nocturne est le système visuel d'EPICKEM : un fond noir ou blanc, un seul bleu, et le score avant tout. Il vaut pour le web, l'application mobile et le dashboard LAN.

## Charte graphique

- [Mini charte (PDF, 2 pages)](./charte-graphique.pdf) : principes, logo, couleurs, typographie, composants, accessibilité et ton.
- [Design system complet (HTML)](./charte-graphique.html) : la même chose en détail, avec les 20 composants.

Contrastes vérifiés dans les deux thèmes : au moins 4,5:1 pour le texte et 3:1 pour les contours de contrôle. Juste et faux sont toujours doublés d'une icône et d'un mot.

## Maquettes

[Prototype des parcours clés (HTML)](./maquettes/parcours-cles.html) : on passe d'un écran à l'autre depuis le menu de gauche.

- **Administrateur** : créer un tournoi, saisir un résultat.
- **Joueur** : s'inscrire, gérer son équipe et faire son check-in.
- **Spectateur** : pronostic (mobile, thème sombre), Pick'em (mobile, thème clair), arbre complet au clavier et sa vue alternative en liste par tour.
- **Dashboard** : écran de LAN, thème sombre.

Les pastilles orange numérotées indiquent l'ordre de tabulation et le comportement au clavier. Ce sont des notes de conception, pas des éléments de l'interface. Les données affichées sont inventées.

## Design tokens

| Fichier                                            | Pour                                             |
| -------------------------------------------------- | ------------------------------------------------ |
| [tokens.css](../../apps/web/src/styles/tokens.css) | Web (Tailwind v4, bloc `@theme`), dans l'app web |
| [theme.ts](./jetons/theme.ts)                      | Mobile (Expo / React Native)                     |
| [tokens.json](./jetons/tokens.json)                | Référence : valeurs et usage de chaque token     |

Les deux thèmes, clair et sombre, partagent les mêmes noms de tokens. Les valeurs de `tokens.json` font foi. Le fichier `tokens.css` n'existe plus que dans l'app web : modifier un token, c'est modifier `tokens.json` et l'app dans la même PR.
