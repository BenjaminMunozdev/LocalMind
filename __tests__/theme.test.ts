/**
 * Fija los valores de la especificación del rediseño para que nadie los
 * derive por accidente. Si un test de estos falla, o cambió la especificación
 * o alguien inventó un valor.
 *
 * @format
 */

import {color, fontFamily, hairline, radius, space, type} from '../src/theme';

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
