import { useEffect, useState } from "react";

/** Clé du choix mémorisé, relue avant le premier rendu par le script de index.html. */
export const THEME_STORAGE_KEY = "epickem-theme";

type Theme = "light" | "dark";

/** Thème affiché : le choix posé sur <html>, sinon la préférence du système. */
function displayedTheme(): Theme {
  const chosen = document.documentElement.dataset.theme;
  if (chosen === "light" || chosen === "dark") return chosen;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Bascule du thème sombre. Le libellé ne change pas, seul aria-pressed change : un lecteur
 * d'écran annonce « Thème sombre, bouton bascule, activé ». Le choix est mémorisé.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(displayedTheme);

  // Sans choix posé, la page suit le système : le bouton doit le suivre aussi, en cours de visite.
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!query) return;
    const onChange = () => {
      if (!document.documentElement.dataset.theme) setTheme(query.matches ? "dark" : "light");
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Stockage indisponible (navigation privée, quota) : le choix vaut pour cette visite.
    }
    setTheme(next);
  };

  return (
    <button
      type="button"
      aria-pressed={theme === "dark"}
      onClick={toggle}
      className="min-h-11 rounded-control border border-border bg-surface px-3 text-small font-semibold text-fg aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
    >
      Thème sombre
    </button>
  );
}
