/**
 * Thème EPICKEM Nocturne pour l'application mobile (Expo / React Native).
 * Mêmes noms que les tokens web (apps/web/src/styles/tokens.css), en camelCase.
 * Usage : const scheme = useColorScheme(); const c = theme.colors[scheme ?? 'light'];
 */
export const theme = {
  colors: {
    light: {
      surface: "#FFFFFF",
      surfaceMuted: "#F4F5F7",
      surfaceRaised: "#E9EBEF",
      fg: "#121418",
      fgMuted: "#50555E",
      fgSubtle: "#62676F",
      border: "#858A93",
      hairline: "#E3E5E9",
      primary: "#1B3F7A",
      primaryHover: "#15325F",
      onPrimary: "#FFFFFF",
      focus: "#1B3F7A",
      success: "#2F6B3A",
      danger: "#A3261E",
    },
    dark: {
      surface: "#0E0F11",
      surfaceMuted: "#16181B",
      surfaceRaised: "#1F2226",
      fg: "#F2F3F5",
      fgMuted: "#A3A7AE",
      fgSubtle: "#868B93",
      border: "#6F747C",
      hairline: "#2A2D32",
      primary: "#8EC5FF",
      primaryHover: "#B3D8FF",
      onPrimary: "#0E0F11",
      focus: "#8EC5FF",
      success: "#86D494",
      danger: "#FF8A7A",
    },
  },
  font: {
    // Charger avec @expo-google-fonts/archivo : Archivo_400Regular, Archivo_600SemiBold, Archivo_700Bold.
    // React Native n'a pas d'axe de largeur : les titres utilisent Archivo SemiExpanded Bold
    // (@expo-google-fonts/archivo propose les largeurs fixes).
    regular: "Archivo_400Regular",
    semibold: "Archivo_600SemiBold",
    bold: "Archivo_700Bold",
    display: "Archivo_700Bold",
  },
  text: {
    title: { fontSize: 34, lineHeight: 36, letterSpacing: -0.7 },
    subtitle: { fontSize: 20, lineHeight: 26, letterSpacing: -0.2 },
    body: { fontSize: 16, lineHeight: 24 },
    small: { fontSize: 14, lineHeight: 21 },
    caption: { fontSize: 13, lineHeight: 18 },
    button: { fontSize: 15, lineHeight: 20 },
  },
  space: { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 40, 7: 56 },
  radius: { control: 10, choice: 12, panel: 16, full: 9999 },
  /** Zone tactile minimale Android (dp). */
  minTouch: 48,
} as const;

export type ThemeColors = typeof theme.colors.light;
