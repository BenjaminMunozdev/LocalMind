import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  deleteAppearanceImage,
  pickAppearanceImage,
  sweepAppearance,
  type AppearanceKind,
} from '../lib/appearance';
import {
  DECOR_OPACITY,
  WALLPAPER_VEIL,
  clampFraction,
  loadAppearance,
  saveAppearance,
  type Appearance,
} from '../lib/storage';

interface AppearanceContextValue {
  appearance: Appearance;
  /** Abre el selector; si se elige algo, reemplaza la imagen anterior. */
  choose: (kind: AppearanceKind) => Promise<void>;
  remove: (kind: AppearanceKind) => void;
  /** Opacidad de la decoración o velo del fondo, de 0 a 1. */
  setLevel: (kind: AppearanceKind, level: number) => void;
}

const AppearanceContext = createContext<AppearanceContextValue>({
  appearance: {decor: null, wallpaper: null},
  choose: async () => {},
  remove: () => {},
  setLevel: () => {},
});

/**
 * Decoración y fondo de la conversación. Van en su propio contexto, aparte
 * del tema: solo los leen la conversación y Ajustes, y mover un deslizador no
 * debe repintar todo lo que usa colores.
 */
export function AppearanceProvider({children}: {children: React.ReactNode}) {
  const [appearance, setAppearance] = useState<Appearance>(loadAppearance);

  // Al arrancar, lo que quedó en la carpeta sin estar elegido sobra.
  useEffect(() => {
    const initial = loadAppearance();
    const inUse = [initial.decor?.path, initial.wallpaper?.path].filter(
      (p): p is string => !!p,
    );
    sweepAppearance(new Set(inUse));
  }, []);

  // Lo último elegido, para calcular el cambio y sus efectos (guardar, borrar
  // la imagen anterior) fuera del actualizador de estado.
  const latest = useRef(appearance);
  const commit = useCallback((update: (prev: Appearance) => Appearance) => {
    const next = update(latest.current);
    latest.current = next;
    saveAppearance(next);
    setAppearance(next);
  }, []);

  const choose = useCallback(
    async (kind: AppearanceKind) => {
      const path = await pickAppearanceImage(kind);
      if (!path) {
        return;
      }
      commit(prev => {
        const old = prev[kind]?.path;
        if (old && old !== path) {
          deleteAppearanceImage(old);
        }
        return kind === 'decor'
          ? {...prev, decor: {path, opacity: prev.decor?.opacity ?? DECOR_OPACITY.default}}
          : {...prev, wallpaper: {path, veil: prev.wallpaper?.veil ?? WALLPAPER_VEIL.default}};
      });
      console.info(`[apariencia] ${kind === 'decor' ? 'decoración' : 'fondo'} elegido`);
    },
    [commit],
  );

  const remove = useCallback(
    (kind: AppearanceKind) => {
      commit(prev => {
        const old = prev[kind]?.path;
        if (old) {
          deleteAppearanceImage(old);
        }
        return {...prev, [kind]: null};
      });
    },
    [commit],
  );

  const setLevel = useCallback(
    (kind: AppearanceKind, level: number) => {
      commit(prev => {
        if (kind === 'decor') {
          return prev.decor
            ? {...prev, decor: {...prev.decor, opacity: clampFraction(level, DECOR_OPACITY)}}
            : prev;
        }
        return prev.wallpaper
          ? {...prev, wallpaper: {...prev.wallpaper, veil: clampFraction(level, WALLPAPER_VEIL)}}
          : prev;
      });
    },
    [commit],
  );

  const value = useMemo(
    () => ({appearance, choose, remove, setLevel}),
    [appearance, choose, remove, setLevel],
  );
  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance(): AppearanceContextValue {
  return useContext(AppearanceContext);
}
