/**
 * Thème EPICKEM Nocturne pour l'application mobile (Expo / React Native) : export de la charte (#11).
 * Généré depuis tokens.json. Mêmes noms que tokens.css, en camelCase ; rayons sans préfixe.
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
      border: "#7D828B",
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
    // @expo-google-fonts/archivo. En React Native la graisse passe par la famille (fontFamily),
    // pas par fontWeight. Pas d'axe de largeur : titres en Archivo SemiExpanded Bold si chargé.
    regular: "Archivo_400Regular",
    semibold: "Archivo_600SemiBold",
    bold: "Archivo_700Bold",
    display: "Archivo_700Bold",
  },
  text: {
    score: { fontFamily: "Archivo_700Bold", fontSize: 150, lineHeight: 135, letterSpacing: -3.0 },
    screenTitle: {
      fontFamily: "Archivo_700Bold",
      fontSize: 88,
      lineHeight: 88,
      letterSpacing: -1.8,
    },
    title: { fontFamily: "Archivo_700Bold", fontSize: 34, lineHeight: 36, letterSpacing: -0.7 },
    subtitle: { fontFamily: "Archivo_700Bold", fontSize: 20, lineHeight: 26, letterSpacing: -0.2 },
    body: { fontFamily: "Archivo_400Regular", fontSize: 16, lineHeight: 24 },
    bodyStrong: { fontFamily: "Archivo_600SemiBold", fontSize: 16, lineHeight: 24 },
    small: { fontFamily: "Archivo_400Regular", fontSize: 14, lineHeight: 21 },
    caption: { fontFamily: "Archivo_400Regular", fontSize: 13, lineHeight: 18 },
    button: { fontFamily: "Archivo_700Bold", fontSize: 15, lineHeight: 20 },
  },
  space: { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 40, 7: 56 },
  radius: { control: 10, choice: 12, panel: 16, chip: 6, full: 9999 },
  /** Zone tactile minimale Android (dp). */
  minTouch: 48,
} as const;

export type ThemeColors = typeof theme.colors.light;
