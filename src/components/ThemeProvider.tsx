import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {StatusBar} from 'react-native';
import {loadThemeId, saveThemeId} from '../lib/storage';
import {setNavigationBar} from '../lib/systemBars';
import {DEFAULT_THEME, themes, type Theme, type ThemeId} from '../theme';

/**
 * El tema activo, para toda la app.
 *
 * Lo elegido se guarda en MMKV y se lee al arrancar, antes del primer render:
 * así la app no parpadea en café antes de pasar al tema guardado. Cambiarlo
 * se aplica al instante, sin reiniciar: las pantallas leen el tema del
 * contexto y sus estilos se rehacen una vez por tema (`useStyles`).
 *
 * Las barras del sistema también siguen al tema: los temas claros llevan
 * iconos oscuros.
 */

interface ThemeContextValue {
  theme: Theme;
  themeId: ThemeId;
  setThemeId: (id: ThemeId) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: themes[DEFAULT_THEME],
  themeId: DEFAULT_THEME,
  setThemeId: () => {},
});

export function ThemeProvider({children}: {children: React.ReactNode}) {
  const [themeId, setId] = useState<ThemeId>(loadThemeId);
  const setThemeId = useCallback((id: ThemeId) => {
    setId(id);
    saveThemeId(id);
  }, []);
  const theme = themes[themeId];

  useEffect(() => {
    setNavigationBar(theme.bg.app, theme.statusBar === 'dark-content');
  }, [theme]);

  const value = useMemo(
    () => ({theme, themeId, setThemeId}),
    [theme, themeId, setThemeId],
  );
  return (
    <ThemeContext.Provider value={value}>
      <StatusBar barStyle={theme.statusBar} backgroundColor={theme.bg.app} />
      {children}
    </ThemeContext.Provider>
  );
}

/** El tema activo. */
export function useTheme(): Theme {
  return useContext(ThemeContext).theme;
}

/** El tema elegido y cómo cambiarlo, para el selector de Ajustes. */
export function useThemeChoice(): {
  themeId: ThemeId;
  setThemeId: (id: ThemeId) => void;
} {
  const {themeId, setThemeId} = useContext(ThemeContext);
  return {themeId, setThemeId};
}

/**
 * Estilos hechos una sola vez por tema y por función: `make` va declarada a
 * nivel de módulo, y su resultado se guarda por tema. Ningún render rehace
 * un StyleSheet; cambiar de tema hace uno nuevo por pantalla, la primera vez.
 */
const styleCache = new WeakMap<object, WeakMap<Theme, unknown>>();

export function useStyles<T>(make: (t: Theme) => T): T {
  const theme = useTheme();
  let perTheme = styleCache.get(make);
  if (!perTheme) {
    perTheme = new WeakMap();
    styleCache.set(make, perTheme);
  }
  let styles = perTheme.get(theme) as T | undefined;
  if (styles === undefined) {
    styles = make(theme);
    perTheme.set(theme, styles);
  }
  return styles;
}
