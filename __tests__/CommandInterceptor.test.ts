/**
 * @format
 */

import {CommandInterceptor} from '../src/lib/CommandInterceptor';

/** Alimenta el texto carácter a carácter, como llegan los tokens reales. */
function feedChars(interceptor: CommandInterceptor, text: string) {
  for (const char of text) {
    interceptor.feed(char);
  }
}

describe('CommandInterceptor', () => {
  it('reenvía el texto normal a la UI y al historial', () => {
    const tokens: string[] = [];
    const it_ = new CommandInterceptor(t => tokens.push(t), () => {});

    feedChars(it_, 'Hola mundo');
    it_.flush();

    expect(tokens.join('')).toBe('Hola mundo');
    expect(it_.getEmittedText()).toBe('Hola mundo');
    expect(it_.getHistoryText()).toBe('Hola mundo');
  });

  it('intercepta [BUSCAR:…] y lo mantiene fuera de la UI y del historial', () => {
    const queries: string[] = [];
    const it_ = new CommandInterceptor(
      () => {},
      q => queries.push(q),
    );

    feedChars(it_, 'Déjame ver. [BUSCAR:clima Santiago hoy]');
    it_.flush();

    expect(queries).toEqual(['clima Santiago hoy']);
    // Ni el comando ni feedback alguno: eso lo decide quien llama.
    expect(it_.getEmittedText()).toBe('Déjame ver. ');
    expect(it_.getHistoryText()).toBe('Déjame ver. ');
    expect(it_.getHistoryText()).not.toContain('BUSCAR');
  });

  it('emite como literal un corchete que no abre un comando', () => {
    const it_ = new CommandInterceptor(
      () => {},
      () => {},
    );

    feedChars(it_, 'array[0] y [BUSCA algo]');
    it_.flush();

    expect(it_.getEmittedText()).toBe('array[0] y [BUSCA algo]');
    expect(it_.getHistoryText()).toBe('array[0] y [BUSCA algo]');
  });

  it('emite como literal un comando que nunca cierra', () => {
    const onSearch = jest.fn();
    const it_ = new CommandInterceptor(() => {}, onSearch);

    feedChars(it_, 'texto [BUSCAR:sin cerrar');
    it_.flush();

    expect(onSearch).not.toHaveBeenCalled();
    expect(it_.getEmittedText()).toBe('texto [BUSCAR:sin cerrar');
  });

  it('detecta el comando aunque llegue partido entre tokens', () => {
    const queries: string[] = [];
    const it_ = new CommandInterceptor(
      () => {},
      q => queries.push(q),
    );

    // Partición arbitraria, como hace el tokenizador.
    ['ok [BUS', 'CAR:noti', 'cias hoy', ']'].forEach(t => it_.feed(t));
    it_.flush();

    expect(queries).toEqual(['noticias hoy']);
    expect(it_.getHistoryText()).toBe('ok ');
  });

  it('con interceptCommands:false trata [BUSCAR:…] como texto normal', () => {
    const onSearch = jest.fn();
    const it_ = new CommandInterceptor(() => {}, onSearch, {
      interceptCommands: false,
    });

    feedChars(it_, 'resumen [BUSCAR:otra cosa] fin');
    it_.flush();

    expect(onSearch).not.toHaveBeenCalled();
    expect(it_.getEmittedText()).toBe('resumen [BUSCAR:otra cosa] fin');
    expect(it_.getHistoryText()).toBe('resumen [BUSCAR:otra cosa] fin');
  });
});
