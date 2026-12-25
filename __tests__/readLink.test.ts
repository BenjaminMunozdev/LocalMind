/**
 * El enlace del mensaje y el comienzo de la página que se le pasa al modelo.
 */

import {linkHost, linkIn} from '../src/lib/search';
import {headOf} from '../src/lib/search/webPage';

describe('enlace en el mensaje', () => {
  it('saca el primer enlace sin la puntuación que lo cierra', () => {
    expect(linkIn('mira (https://ejemplo.cl/a?b=1).')).toBe('https://ejemplo.cl/a?b=1');
    expect(linkIn('Título\nhttps://x.dev/p resume')).toBe('https://x.dev/p');
    expect(linkIn('sin enlace, solo ejemplo.cl')).toBeNull();
  });

  it('el aviso muestra el dominio, sin www', () => {
    expect(linkHost('https://www.ejemplo.cl/nota?x=1')).toBe('ejemplo.cl');
  });
});

describe('comienzo de la página', () => {
  const md = [
    'Inicio',
    'Menú',
    '# Título del artículo',
    'Este es el primer párrafo del contenido, con bastante texto para contar.',
    'Y este es el segundo párrafo, que también habla del tema principal aquí.',
  ].join('\n\n');

  it('salta menús y títulos cortos y deja los párrafos en orden', () => {
    expect(headOf(md, 1000)).toBe(
      'Este es el primer párrafo del contenido, con bastante texto para contar.\n' +
        'Y este es el segundo párrafo, que también habla del tema principal aquí.',
    );
  });

  it('corta en una palabra al llegar al tope', () => {
    const out = headOf(md, 120);
    expect(out.length).toBeLessThanOrEqual(121);
    expect(out.endsWith('…')).toBe(true);
  });
});
