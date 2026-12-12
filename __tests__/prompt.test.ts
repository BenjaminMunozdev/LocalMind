import {fechaLarga, fillPromptVars} from '../src/lib/prompt';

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

import {
  buildRequest,
  DEFAULT_SYSTEM_PROMPT,
  MAX_PROMPT_CHARS,
  promptToStore,
  readStoredPrompt,
  replaceSystemPrompt,
  seedHistory,
} from '../src/lib/prompt';

describe('armar la petición', () => {
  const now = new Date(2026, 11, 8, 12);

  it('rellena {fecha} solo en lo que viaja, no en el historial', () => {
    const history = seedHistory('Hoy es {fecha}.', [{role: 'user', content: 'hola'}]);
    const request = buildRequest(history, {temperature: 0.4, enableThinking: true}, now);
    expect(request.messages[0].content).toBe('Hoy es martes 8 de diciembre de 2026.');
    expect(history[0].content).toBe('Hoy es {fecha}.');
    expect(request.temperature).toBe(0.4);
    expect(request.enableThinking).toBe(true);
  });

  it('cambia el prompt de un historial sin tocar los turnos', () => {
    const history = seedHistory('viejo', [{role: 'user', content: 'hola'}]);
    replaceSystemPrompt(history, 'nuevo');
    expect(history).toEqual([
      {role: 'system', content: 'nuevo'},
      {role: 'user', content: 'hola'},
    ]);
  });
});

describe('prompt guardado', () => {
  it('el de fábrica no se guarda; uno propio sí, cortado al tope', () => {
    expect(promptToStore(DEFAULT_SYSTEM_PROMPT, DEFAULT_SYSTEM_PROMPT)).toBeNull();
    expect(promptToStore('x'.repeat(MAX_PROMPT_CHARS + 5), DEFAULT_SYSTEM_PROMPT)).toHaveLength(
      MAX_PROMPT_CHARS,
    );
  });

  it('vacío o basura cae al de fábrica', () => {
    expect(readStoredPrompt('', 'fábrica')).toBe('fábrica');
    expect(readStoredPrompt(undefined, 'fábrica')).toBe('fábrica');
    expect(readStoredPrompt('mío', 'fábrica')).toBe('mío');
  });
});
