import type {ChatMessage} from '../src/lib/chat/types';
import {getMaxInteractions, shrinkToFit, trimHistory} from '../src/lib/chats';

const SYSTEM: ChatMessage = {role: 'system', content: 'sé breve'};

function turns(n: number): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (let i = 0; i < n; i++) {
    out.push({role: 'user', content: `pregunta ${i}`});
    out.push({role: 'assistant', content: `respuesta ${i}`});
  }
  return out;
}

describe('ventana de mensajes', () => {
  it('deja el prompt y los últimos pares, y cuenta lo que quitó', () => {
    const {messages, dropped} = trimHistory([SYSTEM, ...turns(5)], 2);
    expect(messages[0]).toBe(SYSTEM);
    expect(messages.slice(1).map(m => m.content)).toEqual([
      'pregunta 3',
      'respuesta 3',
      'pregunta 4',
      'respuesta 4',
    ]);
    expect(dropped).toBe(6);
  });

  it('con poca RAM caben menos turnos', () => {
    expect(getMaxInteractions(true)).toBeLessThan(getMaxInteractions(false));
  });

  it('al recortar por la ventana del proveedor empieza en un mensaje del usuario', () => {
    const history = [SYSTEM, ...turns(4), {role: 'user', content: 'la de ahora'} as ChatMessage];
    const {messages, dropped} = shrinkToFit(history, {max: 100, requested: 400});
    expect(dropped).toBeGreaterThan(0);
    expect(messages[0]).toBe(SYSTEM);
    expect(messages[1].role).toBe('user');
    expect(messages[messages.length - 1].content).toBe('la de ahora');
  });
});
