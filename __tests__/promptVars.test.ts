import {fechaLarga, fillPromptVars} from '../src/lib/promptVars';

describe('promptVars', () => {
  // 8 de diciembre de 2026, a mediodía local: sin bordes de zona horaria.
  const day = new Date(2026, 11, 8, 12, 0, 0);

  it('escribe la fecha larga en español', () => {
    expect(fechaLarga(day)).toBe('martes 8 de diciembre de 2026');
  });

  it('rellena {fecha} todas las veces que aparece', () => {
    expect(fillPromptVars('Hoy es {fecha}. ({fecha})', day)).toBe(
      'Hoy es martes 8 de diciembre de 2026. (martes 8 de diciembre de 2026)',
    );
  });

  it('un prompt sin huecos queda igual', () => {
    expect(fillPromptVars('Eres un asistente.', day)).toBe('Eres un asistente.');
  });
});
