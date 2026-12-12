import type {ChatEngine} from '../src/lib/chat/types';
import {
  failedFeedback,
  isSearchNotice,
  PAGE_CHARS_FAST,
  PAGE_CHARS_SLOW,
  SEARCH_FEEDBACK,
  searchOptionsFor,
  shouldSearchFirst,
  withResultsInQuestion,
} from '../src/lib/search';

describe('búsqueda del turno', () => {
  const fresh = '¿a cuánto está el dólar hoy?';

  it('busca antes solo en local, con la búsqueda propia y sin imagen', () => {
    const base = {local: true, builtInSearch: true, hasImages: false};
    expect(shouldSearchFirst(fresh, base)).toBe(true);
    expect(shouldSearchFirst(fresh, {...base, local: false})).toBe(false);
    expect(shouldSearchFirst(fresh, {...base, builtInSearch: false})).toBe(false);
    expect(shouldSearchFirst(fresh, {...base, hasImages: true})).toBe(false);
    expect(shouldSearchFirst('escríbeme un poema', base)).toBe(false);
  });

  it('lee más página con un motor rápido', () => {
    const remote = {kind: 'remote'} as ChatEngine;
    const ggufCpu = {kind: 'local', runtime: 'llama', gpu: false} as unknown as ChatEngine;
    const litertGpu = {kind: 'local', runtime: 'litert', gpu: true} as unknown as ChatEngine;
    expect(searchOptionsFor(remote).pageChars).toBe(PAGE_CHARS_FAST);
    expect(searchOptionsFor(litertGpu).pageChars).toBe(PAGE_CHARS_FAST);
    expect(searchOptionsFor(ggufCpu).pageChars).toBe(PAGE_CHARS_SLOW);
  });

  it('los resultados van en el mismo mensaje que la pregunta', () => {
    const history = [
      {role: 'system' as const, content: 'p'},
      {role: 'user' as const, content: fresh},
    ];
    expect(withResultsInQuestion(history, fresh, 'RESULTADOS')?.[1].content).toBe(
      `${fresh}\n\nRESULTADOS`,
    );
    expect(withResultsInQuestion(history, 'otra', 'RESULTADOS')).toBeNull();
  });

  it('los avisos son de la app, no tokens del modelo', () => {
    expect(isSearchNotice(SEARCH_FEEDBACK)).toBe(true);
    expect(isSearchNotice('hola')).toBe(false);
    expect(failedFeedback('resultados normales')).toBe('');
  });
});
