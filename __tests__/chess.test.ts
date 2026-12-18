/**
 * El árbitro del ajedrez escondido: qué jugadas se aceptan, qué ve el modelo
 * y qué pasa cuando no da una jugada legal.
 *
 * @format
 */

import {
  analyzeMoves,
  Chess,
  chessMessages,
  chooseAiMove,
  gameResult,
  legalMovesGrammar,
  movesText,
  parseModelMove,
  parseUserMove,
} from '../src/lib/chess';

function playMoves(moves: string): Chess {
  const g = new Chess();
  moves.split(' ').forEach(m => g.move(m));
  return g;
}

function note(game: Chess, move: string): string {
  const found = analyzeMoves(game).moves.find(m => m.san === move);
  if (!found) {
    throw new Error(`${move} no es legal`);
  }
  return found.note;
}

function san(game: Chess, input: string): string {
  const r = parseUserMove(game, input);
  if ('error' in r) {
    throw new Error(r.error);
  }
  return r.move.san;
}

describe('jugadas del usuario', () => {
  it('acepta SAN, peón con P, coordenadas y guiones', () => {
    const g = new Chess();
    expect(san(g, 'e4')).toBe('e4');
    expect(san(g, 'Pe4')).toBe('e4');
    expect(san(g, 'e2e4')).toBe('e4');
    expect(san(g, 'e2-e4')).toBe('e4');
    expect(san(g, 'Nf3')).toBe('Nf3');
    expect(san(g, 'g1f3')).toBe('Nf3');
  });

  it('acepta las letras en español', () => {
    const g = new Chess();
    expect(san(g, 'Cf3')).toBe('Nf3');
    g.load('4k3/8/8/8/8/8/3PPP2/3QKB2 w - - 0 1');
    expect(san(g, 'Dc2')).toBe('Qc2');
  });

  it('enroque con O o con cero, y jaque escrito o no', () => {
    const g = new Chess('4k3/8/8/8/8/8/8/4K2R w K - 0 1');
    expect(san(g, '0-0')).toBe('O-O');
    expect(san(g, 'O-O')).toBe('O-O');
    const h = new Chess('4k3/8/8/8/8/8/8/R3K3 w - - 0 1');
    expect(san(h, 'Ra8')).toBe('Ra8+');
    expect(san(h, 'Ra8+')).toBe('Ra8+');
  });

  it('corona a dama si no se dice otra pieza', () => {
    const g = new Chess('8/4P3/8/8/8/8/k7/4K3 w - - 0 1');
    expect(san(g, 'e7e8')).toBe('e8=Q');
    expect(san(g, 'e7e8n')).toBe('e8=N');
    expect(san(g, 'e8N')).toBe('e8=N');
  });

  it('rechaza lo ilegal con un motivo', () => {
    const r = parseUserMove(new Chess(), 'e5');
    expect(r).toEqual({error: '«e5» no es una jugada legal'});
  });

  it('si «R» puede ser rey o torre, no adivina', () => {
    // Rey en e1 y torre en h1: Rf1 sirve para los dos.
    const g = new Chess('4k3/8/8/8/8/8/8/4K2R w - - 0 1');
    const r = parseUserMove(g, 'Rf1');
    expect('error' in r && r.error).toContain('Kf1 (rey) o Rf1 (torre)');
    expect(san(g, 'h1f1')).toBe('Rf1');
  });
});

describe('lo que ve el modelo', () => {
  it('la partida, su color y las jugadas legales, sin el chat', () => {
    const g = new Chess();
    g.move('e4');
    const [system, user] = chessMessages(g);
    expect(system.role).toBe('system');
    expect(user.content).toContain('Partida: 1. e4');
    expect(user.content).toContain('Juegas con negras y te toca.');
    expect(user.content).toContain('Nc6');
    expect(user.content).not.toContain('Nf3 ');
  });

  it('si ya respondió algo inválido, se lo dice', () => {
    const [, user] = chessMessages(new Chess(), ['Ke9']);
    expect(user.content).toContain('Ya respondiste «Ke9», y no es una jugada legal.');
  });

  it('cada jugada lleva su nota: el mate en una', () => {
    const g = playMoves('e4 e5 Bc4 Nc6 Qh5 Nf6');
    expect(note(g, 'Qxf7#')).toBe('mate');
    expect(chessMessages(g)[1].content).toContain('Qxf7# (mate)');
  });

  it('una captura que deja la pieza colgada lo dice', () => {
    const g = playMoves('e4 e5 Nf3 Nc6');
    expect(note(g, 'Nxe5')).toBe('captura el peón, pierde el caballo');
    expect(note(g, 'd4')).toBe('');
  });

  it('con una pieza atacada, avisa y marca las jugadas que la salvan', () => {
    const g = playMoves('e4 Nf6 e5');
    const {warnings} = analyzeMoves(g);
    expect(warnings.join(' ')).toContain('Te pueden capturar el caballo de f6.');
    expect(note(g, 'Nd5')).toBe('salva el caballo');
    expect(note(g, 'd6')).toBe('');
  });

  it('«salva» mira la pieza atacada, aunque quede otra cosa colgada', () => {
    // El caballo de e5 está atacado por la dama, y el peón de g2 también.
    const g = playMoves('e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5');
    expect(note(g, 'Nxf7')).toBe('captura el peón, salva el caballo');
    expect(note(g, 'Qe2')).toBe('pierde la dama');
    expect(note(g, 'Nc6')).toBe('');
  });

  it('con un mate amenazado, marca las jugadas que lo evitan', () => {
    const g = playMoves('e4 e5 Bc4 Nc6 Qh5');
    const {warnings} = analyzeMoves(g);
    expect(warnings.join(' ')).toContain('Te amenazan con mate: Qxf7#.');
    expect(note(g, 'g6')).toContain('evita el mate');
    expect(note(g, 'Qe7')).toContain('evita el mate');
    expect(note(g, 'Nf6')).not.toContain('evita el mate');
    expect(chessMessages(g)[1].content).toContain('Te amenazan con mate');
  });

  it('movesText numera de a pares', () => {
    expect(movesText(['e4', 'e5', 'Nf3'])).toBe('1. e4 e5 2. Nf3');
  });

  it('la gramática solo admite las jugadas legales', () => {
    const grammar = legalMovesGrammar(new Chess());
    expect(grammar.startsWith('root ::= ')).toBe(true);
    expect(grammar).toContain('"e4"');
    expect(grammar).toContain('"Nf3"');
    expect(grammar.split(' | ')).toHaveLength(20);
  });
});

describe('la respuesta del modelo', () => {
  it('saca la jugada de una frase, con número o en español', () => {
    const g = new Chess();
    expect(parseModelMove(g, 'Mi jugada es Nf3.')?.san).toBe('Nf3');
    expect(parseModelMove(g, '1. e4')?.san).toBe('e4');
    expect(parseModelMove(g, 'Juego Cc3')?.san).toBe('Nc3');
    expect(parseModelMove(g, '<think>e4 o d4</think> d4')?.san).toBe('d4');
    expect(parseModelMove(g, 'no sé')).toBeNull();
  });

  it('entiende la jugada de negras con puntos, con o sin número', () => {
    const g = new Chess();
    g.move('e4');
    // Gemma contesta así; antes se descartaba y se jugaba al azar.
    expect(parseModelMove(g, '...f6')?.san).toBe('f6');
    expect(parseModelMove(g, '1...e5')?.san).toBe('e5');
    expect(parseModelMove(g, '... Nf6')?.san).toBe('Nf6');
  });

  it('con una jugada legal a la primera, la juega', async () => {
    const ask = jest.fn(async (_m: unknown, _g: string) => 'e4');
    const turn = await chooseAiMove(new Chess(), ask);
    expect(turn).toMatchObject({random: false, answers: ['e4']});
    expect(turn.move.san).toBe('e4');
    expect(ask.mock.calls[0][1]).toContain('"e4"');
  });

  it('reintenta diciéndole lo que falló, y al tercer fallo juega al azar', async () => {
    const ask = jest.fn(async (_m: unknown, _g: string) => 'Ke9');
    const turn = await chooseAiMove(new Chess(), ask, () => 0);
    expect(ask).toHaveBeenCalledTimes(3);
    expect((ask.mock.calls[2][0] as any)[1].content).toContain('«Ke9», «Ke9»');
    expect(turn.random).toBe(true);
    expect(new Chess().moves()).toContain(turn.move.san);
  });
});

describe('resultado', () => {
  it('mate, del lado de quien juega', () => {
    const g = new Chess();
    for (const m of ['f3', 'e5', 'g4', 'Qh4#']) {
      g.move(m);
    }
    expect(gameResult(g, 'w')).toBe('jaque mate · gana la IA');
    expect(gameResult(g, 'b')).toBe('jaque mate · ganaste');
  });

  it('ahogado y partida en curso', () => {
    expect(gameResult(new Chess('k7/8/1Q6/8/8/8/8/7K b - - 0 1'), 'w')).toBe(
      'tablas por ahogado',
    );
    expect(gameResult(new Chess(), 'w')).toBeNull();
  });
});
