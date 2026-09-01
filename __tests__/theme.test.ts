/**
 * Fija los valores de la hoja "tokens" para que nadie los derive por accidente.
 * Si un test de estos falla, o cambió el handoff o alguien inventó un valor.
 *
 * @format
 */

import {color, fontFamily, hairline, space, type} from '../src/theme';

describe('paleta', () => {
  it('coincide con la hoja, token a token', () => {
    expect(color.bg.base).toBe('#0A0A0A');
    expect(color.bg.inset).toBe('#121212');
    expect(color.bg.press).toBe('#101010');
    expect(color.rule.hair).toBe('#1F1F1F');
    expect(color.rule.strong).toBe('#2A2A2A');
    expect(color.fg.hi).toBe('#EDEDE8');
    expect(color.fg.base).toBe('#C9C9C2');
    expect(color.fg.dim).toBe('#9A9A93');
    expect(color.fg.mute).toBe('#7E7E77');
    expect(color.fg.ghost).toBe('#5E5E58');
    expect(color.code.string).toBe('#A8A399');
    expect(color.accent).toBe('#F2A93B');
  });

  it('no tiene tokens de más ni de menos', () => {
    expect(Object.keys(color.bg).sort()).toEqual(['base', 'inset', 'press']);
    expect(Object.keys(color.rule).sort()).toEqual(['hair', 'strong']);
    expect(Object.keys(color.fg).sort()).toEqual([
      'base',
      'dim',
      'ghost',
      'hi',
      'mute',
    ]);
    expect(Object.keys(color.code)).toEqual(['string']);
  });
});

describe('escala tipográfica', () => {
  // El peso de la hoja va codificado en la familia, no en fontWeight.
  const expected = {
    nano: {fontSize: 10, lineHeight: 14, family: fontFamily.semibold},
    meta: {fontSize: 11, lineHeight: 17, family: fontFamily.regular},
    ui: {fontSize: 13, lineHeight: 21, family: fontFamily.regular},
    code: {fontSize: 13, lineHeight: 21, family: fontFamily.regular},
    body: {fontSize: 15, lineHeight: 24, family: fontFamily.regular},
    lead: {fontSize: 17, lineHeight: 24, family: fontFamily.semibold},
    display: {fontSize: 22, lineHeight: 28, family: fontFamily.semibold},
  } as const;

  it.each(Object.entries(expected))(
    'type.%s conserva tamaño, interlineado y peso',
    (name, spec) => {
      const style = type[name as keyof typeof type];
      expect(style.fontSize).toBe(spec.fontSize);
      expect(style.lineHeight).toBe(spec.lineHeight);
      expect(style.fontFamily).toBe(spec.family);
    },
  );

  it('nunca usa fontWeight: Android sintetizaría bold sobre la familia', () => {
    for (const style of Object.values(type)) {
      expect(style).not.toHaveProperty('fontWeight');
    }
  });

  it('usa las familias empaquetadas, no la fuente del sistema', () => {
    for (const style of Object.values(type)) {
      expect(style.fontFamily).toMatch(/^JetBrainsMono-/);
    }
  });

  it('convierte el tracking de em a puntos con em × fontSize', () => {
    expect(type.nano.letterSpacing).toBeCloseTo(0.14 * 10, 5);
    expect(type.meta.letterSpacing).toBeCloseTo(0.04 * 11, 5);
    expect(type.lead.letterSpacing).toBeCloseTo(-0.01 * 17, 5);
    expect(type.display.letterSpacing).toBeCloseTo(-0.01 * 22, 5);
  });

  it('no inventa tracking donde la hoja no lo especifica', () => {
    expect(type.ui).not.toHaveProperty('letterSpacing');
    expect(type.code).not.toHaveProperty('letterSpacing');
    expect(type.body).not.toHaveProperty('letterSpacing');
  });

  it('no tiene escalones de más', () => {
    expect(Object.keys(type).sort()).toEqual([
      'body',
      'code',
      'display',
      'lead',
      'meta',
      'nano',
      'ui',
    ]);
  });
});

describe('reglas', () => {
  it('mantiene las medidas de la hoja', () => {
    expect(space.gutter).toBe(16);
    expect(space.quote).toBe(14);
    expect(space.touch).toBe(44);
    expect(space.rhythm).toBe(4);
    expect(space.block).toBe(20);
    expect(space.blockLoose).toBe(24);
    expect(hairline).toBe(1);
  });

  it('todo espaciado es múltiplo del ritmo vertical', () => {
    for (const value of [space.gutter, space.block, space.blockLoose, space.touch]) {
      expect(value % space.rhythm).toBe(0);
    }
  });

  it('no expone radio ni sombra: el diseño los prohíbe', () => {
    const theme = require('../src/theme');
    expect(theme).not.toHaveProperty('radius');
    expect(theme).not.toHaveProperty('shadow');
    expect(theme).not.toHaveProperty('elevation');
  });
});
