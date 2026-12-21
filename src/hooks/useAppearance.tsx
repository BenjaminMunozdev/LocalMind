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
} from '../lib/appearance';
import {
  DECOR_OPACITY,
  DECOR_SIZE,
  FIRST_DECOR_SPOT,
  MAX_DECORATIONS,
  NO_APPEARANCE,
  WALLPAPER_VEIL,
  clampFraction,
  clampSize,
  clampSpot,
  loadAppearance,
  saveAppearance,
  type Appearance,
  type Decoration,
} from '../lib/storage';

/** Posición y tamaño de una decoración, lo que se cambia al acomodar. */
export type DecorPlacement = Pick<Decoration, 'id' | 'x' | 'y' | 'size'>;

interface AppearanceContextValue {
  appearance: Appearance;
  /** Abre el selector y agrega una decoración, hasta MAX_DECORATIONS. */
  addDecoration: () => Promise<void>;
  removeDecoration: (id: string) => void;
  setDecorOpacity: (id: string, opacity: number) => void;
  /** Fija lo acomodado en el chat: posición y tamaño de cada una. */
  placeDecorations: (placements: DecorPlacement[]) => void;
  /** Abre el selector; si se elige algo, reemplaza el fondo anterior. */
  chooseWallpaper: () => Promise<void>;
  removeWallpaper: () => void;
  setVeil: (veil: number) => void;
}

const noop = () => {};
const AppearanceContext = createContext<AppearanceContextValue>({
  appearance: NO_APPEARANCE,
  addDecoration: async () => {},
  removeDecoration: noop,
  setDecorOpacity: noop,
  placeDecorations: noop,
  chooseWallpaper: async () => {},
  removeWallpaper: noop,
  setVeil: noop,
});

/** Donde aparece una decoración nueva: la primera, donde iba la única de
 * antes; las demás, en el centro y más chicas, para acomodarlas después. */
function newDecoration(path: string, existing: number): Decoration {
  const first = existing === 0;
  return {
    id: `d${Date.now().toString(36)}`,
    path,
    x: first ? FIRST_DECOR_SPOT.x : 0.5,
    y: first ? FIRST_DECOR_SPOT.y : 0.45,
    size: first ? DECOR_SIZE.default : 0.32,
    opacity: DECOR_OPACITY.default,
  };
}

/**
 * Decoraciones y fondo de la conversación. Van en su propio contexto, aparte
 * del tema: solo los leen la conversación y Ajustes, y mover un deslizador no
 * debe repintar todo lo que usa colores.
 */
export function AppearanceProvider({children}: {children: React.ReactNode}) {
  const [appearance, setAppearance] = useState<Appearance>(loadAppearance);

  // Al arrancar, lo que quedó en la carpeta sin estar elegido sobra.
  useEffect(() => {
    const initial = loadAppearance();
    const inUse = initial.decor.map(d => d.path);
    if (initial.wallpaper) {
      inUse.push(initial.wallpaper.path);
    }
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

  const addDecoration = useCallback(async () => {
    if (latest.current.decor.length >= MAX_DECORATIONS) {
      return;
    }
    const path = await pickAppearanceImage('decor');
    if (!path) {
      return;
    }
    commit(prev =>
      prev.decor.length >= MAX_DECORATIONS
        ? prev
        : {...prev, decor: [...prev.decor, newDecoration(path, prev.decor.length)]},
    );
    console.info(`[apariencia] decoración agregada (${latest.current.decor.length}/${MAX_DECORATIONS})`);
  }, [commit]);

  const removeDecoration = useCallback(
    (id: string) => {
      commit(prev => {
        const gone = prev.decor.find(d => d.id === id);
        if (gone) {
          deleteAppearanceImage(gone.path);
        }
        return {...prev, decor: prev.decor.filter(d => d.id !== id)};
      });
    },
    [commit],
  );

  const setDecorOpacity = useCallback(
    (id: string, opacity: number) => {
      commit(prev => ({
        ...prev,
        decor: prev.decor.map(d =>
          d.id === id ? {...d, opacity: clampFraction(opacity, DECOR_OPACITY)} : d,
        ),
      }));
    },
    [commit],
  );

  const placeDecorations = useCallback(
    (placements: DecorPlacement[]) => {
      commit(prev => ({
        ...prev,
        decor: prev.decor.map(d => {
          const p = placements.find(q => q.id === d.id);
          return p
            ? {...d, x: clampSpot(p.x, d.x), y: clampSpot(p.y, d.y), size: clampSize(p.size)}
            : d;
        }),
      }));
      console.info(`[apariencia] ${placements.length} decoración(es) acomodada(s)`);
    },
    [commit],
  );

  const chooseWallpaper = useCallback(async () => {
    const path = await pickAppearanceImage('wallpaper');
    if (!path) {
      return;
    }
    commit(prev => {
      const old = prev.wallpaper?.path;
      if (old && old !== path) {
        deleteAppearanceImage(old);
      }
      return {...prev, wallpaper: {path, veil: prev.wallpaper?.veil ?? WALLPAPER_VEIL.default}};
    });
    console.info('[apariencia] fondo elegido');
  }, [commit]);

  const removeWallpaper = useCallback(() => {
    commit(prev => {
      if (prev.wallpaper) {
        deleteAppearanceImage(prev.wallpaper.path);
      }
      return {...prev, wallpaper: null};
    });
  }, [commit]);

  const setVeil = useCallback(
    (veil: number) => {
      commit(prev =>
        prev.wallpaper
          ? {...prev, wallpaper: {...prev.wallpaper, veil: clampFraction(veil, WALLPAPER_VEIL)}}
          : prev,
      );
    },
    [commit],
  );

  const value = useMemo(
    () => ({
      appearance,
      addDecoration,
      removeDecoration,
      setDecorOpacity,
      placeDecorations,
      chooseWallpaper,
      removeWallpaper,
      setVeil,
    }),
    [
      appearance,
      addDecoration,
      removeDecoration,
      setDecorOpacity,
      placeDecorations,
      chooseWallpaper,
      removeWallpaper,
      setVeil,
    ],
  );
  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance(): AppearanceContextValue {
  return useContext(AppearanceContext);
}
