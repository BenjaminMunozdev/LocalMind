/**
 * Fija los valores de la especificación del rediseño para que nadie los
 * derive por accidente. Si un test de estos falla, o cambió la especificación
 * o alguien inventó un valor.
 *
 * @format
 */

import {
  color,
  fontFamily,
  hairline,
  isThemeId,
  radius,
  space,
  THEME_IDS,
  themes,
  type,
} from '../src/theme';

describe('colores', () => {
  it('coinciden con la especificación, token a token', () => {
    expect(color.bg).toEqual({
      app: '#121212',
      card: '#181818',
      input: '#212121',
      userBubble: '#2A2A2A',
      drawer: '#171717',
      drawerSelected: '#262626',
      sheet: '#1C1C1C',
      sheetSelected: '#262626',
    });
    expect(color.scrim).toBe('rgba(0,0,0,0.6)');
    expect(color.border).toEqual({
      subtle: '#2E2E2E',
      control: '#3A3A3A',
      divider: '#262626',
    });
    expect(color.text).toEqual({
      primary: '#ECECEC',
      secondary: '#A3A3A3',
      tertiary: '#8F8F8F',
      disabled: '#6B6B6B',
    });
    expect(color.accent).toEqual({fill: '#2E2620', on: '#E8D9C8'});
    expect(color.success).toBe('#6FCF97');
    expect(color.button).toEqual({
      primaryBg: '#ECECEC',
      primaryText: '#121212',
    });
  });

  it('no tiene grupos de más ni de menos', () => {
    expect(Object.keys(color).sort()).toEqual([
      'accent',
      'bg',
      'border',
      'button',
      'scrim',
      'success',
      'text',
    ]);
  });
});

describe('familias', () => {
  it('son los PostScript names de los .ttf empaquetados', () => {
    expect(fontFamily).toEqual({
      regular: 'Inter-Regular',
      medium: 'Inter-Medium',
      semibold: 'Inter-SemiBold',
      mono: 'JetBrainsMono-Regular',
    });
  });
});

describe('escala tipográfica', () => {
  // El peso va codificado en la familia, no en fontWeight.
  const expected = {
    greeting: {fontSize: 24, family: fontFamily.semibold, ratio: 1.3},
    headerTitle: {fontSize: 16, family: fontFamily.semibold},
    input: {fontSize: 16, family: fontFamily.regular, ratio: 1.45},
    body: {fontSize: 16, family: fontFamily.regular, ratio: 1.55},
    item: {fontSize: 15, family: fontFamily.medium},
    button: {fontSize: 14, family: fontFamily.semibold},
    secondary: {fontSize: 13, family: fontFamily.regular},
    label: {fontSize: 12, family: fontFamily.regular},
    mono: {fontSize: 12, family: fontFamily.mono},
    suggestion: {fontSize: 14, family: fontFamily.medium},
  } as const;

  it.each(Object.entries(expected))(
    'type.%s conserva tamaño, peso e interlineado',
    (name, spec) => {
      const style: {fontSize: number; fontFamily: string; lineHeight?: number} =
        type[name as keyof typeof type];
      expect(style.fontSize).toBe(spec.fontSize);
      expect(style.fontFamily).toBe(spec.family);
      if ('ratio' in spec) {
        expect(style.lineHeight).toBeCloseTo(spec.fontSize * spec.ratio, 5);
      } else {
        // Sin interlineado en la especificación: no se inventa.
        expect(style).not.toHaveProperty('lineHeight');
      }
    },
  );

  it('nunca usa fontWeight: Android sintetizaría bold sobre la familia', () => {
    for (const style of Object.values(type)) {
      expect(style).not.toHaveProperty('fontWeight');
    }
  });

  it('solo type.mono usa JetBrains Mono', () => {
    for (const [name, style] of Object.entries(type)) {
      expect(style.fontFamily).toMatch(
        name === 'mono' ? /^JetBrainsMono-/ : /^Inter-/,
      );
    }
  });

  it('no tiene escalones de más', () => {
    expect(Object.keys(type).sort()).toEqual(Object.keys(expected).sort());
  });
});

describe('radios', () => {
  it('coinciden con la especificación', () => {
    expect(radius).toEqual({
      composer: 26,
      card: 18,
      chip: 16,
      userBubble: 20,
      sheetTop: 24,
      logo: 14,
      search: 12,
      listItem: 10,
      pill: 999,
    });
  });
});

describe('espaciado', () => {
  it('mantiene las medidas de la especificación', () => {
    expect(space).toEqual({
      unit: 4,
      screen: 16,
      message: 20,
      card: 12,
      touch: 44,
    });
    expect(hairline).toBe(1);
  });

  it('todo espaciado es múltiplo de la base', () => {
    for (const value of Object.values(space)) {
      expect(value % space.unit).toBe(0);
    }
  });
});

describe('temas', () => {
  /** Las rutas de todas las hojas: «bg.app», «radii.card», «band»… */
  function paths(value: unknown, prefix = ''): string[] {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return [prefix];
    }
    return Object.entries(value as Record<string, unknown>)
      .flatMap(([k, v]) => paths(v, prefix ? `${prefix}.${k}` : k))
      .sort();
  }

  it('están los seis, en el orden del selector', () => {
    expect(THEME_IDS).toEqual(['cafe', 'tsubaki', 'sumi', 'sakura', 'nami', 'matcha']);
    expect(Object.keys(themes).sort()).toEqual([...THEME_IDS].sort());
  });

  it.each(THEME_IDS)('%s tiene exactamente las mismas claves que café', id => {
    expect(paths(themes[id])).toEqual(paths(themes.cafe));
  });

  it('café es `color` tal cual, con los radios de `radius`', () => {
    const {cafe} = themes;
    for (const group of Object.keys(color) as (keyof typeof color)[]) {
      expect(cafe[group]).toEqual(color[group]);
    }
    expect(cafe.radii).toEqual({
      userBubble: radius.userBubble,
      card: radius.card,
      composer: radius.composer,
      chip: radius.chip,
      pill: radius.pill,
    });
    expect(cafe.band).toBeNull();
    expect(cafe.code).toBe(color.text.primary);
    expect(cafe.statusBar).toBe('light-content');
  });

  it('la franja tiene tres tramos y la píldora es redonda en todos', () => {
    for (const id of THEME_IDS) {
      const {band, radii} = themes[id];
      expect(band === null || band.length === 3).toBe(true);
      expect(radii.pill).toBe(999);
    }
  });

  it('isThemeId solo acepta los seis', () => {
    expect(isThemeId('sakura')).toBe(true);
    expect(isThemeId('otro')).toBe(false);
    expect(isThemeId(undefined)).toBe(false);
  });
});
