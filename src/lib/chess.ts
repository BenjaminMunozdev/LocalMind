/**
 * chess
 *
 * El ajedrez escondido (/ajedrez). La app es el árbitro: chess.js lleva el
 * tablero y las reglas, y el modelo solo elige una jugada. Un modelo pequeño
 * no puede llevar la posición de memoria; si la lleva él, inventa piezas.
 *
 * Al modelo le llegan la partida en notación algebraica y sus jugadas
 * legales. Con un .gguf, además, una gramática que solo deja escribir una de
 * ellas: no puede hacer trampa. Con LiteRT o un remoto no hay gramática, así
 * que se lee la primera jugada legal de la respuesta; si no trae ninguna, se
 * le vuelve a preguntar, y al tercer fallo se juega una al azar diciéndolo.
 */

import {Chess, type Move, type Square} from 'chess.js';
import type {ChatMessage} from './chat/types';

export type Side = 'w' | 'b';

export const SIDE_NAME: Record<Side, string> = {w: 'blancas', b: 'negras'};

/* ─── Piezas ─── */

/**
 * Las piezas de Font Awesome Free (chess-king, chess-queen…), las mismas para
 * los dos bandos: el color lo pone el estilo. Solo se ven con su fuente
 * (chessBoard.font); con otra, son caracteres de uso privado vacíos.
 */
export const PIECE_GLYPH: Record<string, string> = {
  k: '\uF43F',
  q: '\uF445',
  r: '\uF447',
  b: '\uF43A',
  n: '\uF441',
  p: '\uF443',
};

/* ─── Jugadas del usuario ─── */

/** Letras de pieza en español → en inglés, que es lo que entiende chess.js. */
const SPANISH_PIECES: Record<string, string> = {
  R: 'K', // rey
  D: 'Q', // dama
  T: 'R', // torre
  A: 'B', // alfil
  C: 'N', // caballo
};

/** SAN sin adornos, para comparar: sin jaque, mate ni comentarios. */
function bare(san: string): string {
  return san.replace(/[+#!?]/g, '');
}

/**
 * Lo que el usuario escribe, limpio: «Pe4» → «e4», «0-0» → «O-O»,
 * «e2-e4» → «e2e4». No traduce letras de pieza: eso lo decide quien llama.
 */
function tidy(input: string): string {
  return bare(input.trim())
    .replace(/^0-0-0$/i, 'O-O-O')
    .replace(/^0-0$/i, 'O-O')
    .replace(/^o-o-o$/, 'O-O-O')
    .replace(/^o-o$/, 'O-O')
    .replace(/^[Pp](?=[a-h])/, '')
    .replace(/^([a-h][1-8])[-x]?([a-h][1-8])/i, '$1$2');
}

/** La jugada legal que escribe `text` en SAN inglesa o en coordenadas. */
function matchMove(legal: Move[], text: string): Move | undefined {
  const coords = text.match(/^([a-h][1-8])([a-h][1-8])=?([qrbn])?$/i);
  if (coords) {
    const [, from, to, promo] = coords;
    const hits = legal.filter(
      m => m.from === from.toLowerCase() && m.to === to.toLowerCase(),
    );
    if (hits.length <= 1) {
      return hits[0];
    }
    // Coronación sin pieza: dama.
    const want = (promo ?? 'q').toLowerCase();
    return hits.find(m => m.promotion === want);
  }
  const target = text.replace(/[=]?([QRBN])$/, '=$1');
  return legal.find(m => bare(m.san) === target);
}

export type UserMove = {move: Move} | {error: string};

/**
 * Interpreta una jugada escrita por el usuario, sin aplicarla. Acepta SAN en
 * inglés (Nf3) o en español (Cf3), coordenadas (g1f3) y peón con P (Pe4).
 *
 * «R» es rey en español y torre en inglés: si las dos lecturas son legales y
 * distintas, no se adivina.
 */
export function parseUserMove(game: Chess, input: string): UserMove {
  const text = tidy(input);
  if (!text) {
    return {error: 'escribe una jugada'};
  }
  const legal = game.moves({verbose: true});
  const english = matchMove(legal, text);
  const spanishText = text.replace(/^[RDTAC]/, l => SPANISH_PIECES[l]);
  const spanish =
    spanishText !== text ? matchMove(legal, spanishText) : undefined;

  if (english && spanish && english.san !== spanish.san) {
    return {
      error:
        `«${input.trim()}» puede ser ${spanish.san} (rey) o ${english.san} (torre): ` +
        `usa coordenadas, como ${english.from}${english.to}`,
    };
  }
  const move = english ?? spanish;
  return move ? {move} : {error: `«${input.trim()}» no es una jugada legal`};
}

/* ─── Para el modelo ─── */

/** «1. e4 e5 2. Nf3»: la partida en una línea. */
export function movesText(history: string[]): string {
  const parts: string[] = [];
  history.forEach((san, i) => {
    parts.push(i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san);
  });
  return parts.join(' ');
}

/**
 * Gramática GBNF que solo deja escribir una de las jugadas legales. llama.cpp
 * la aplica al muestrear: el modelo literalmente no puede escribir otra cosa.
 */
export function legalMovesGrammar(game: Chess): string {
  const options = game.moves().map(san => JSON.stringify(san));
  return `root ::= ${options.join(' | ')}`;
}

/**
 * El prompt de una jugada. Va aparte del chat: no lleva su historial ni su
 * system prompt, y la partida crece solo por el final, así que la caché del
 * turno anterior se reutiliza.
 */
export function chessMessages(game: Chess, rejected: string[] = []): ChatMessage[] {
  const side = SIDE_NAME[game.turn()];
  const history = game.history();
  const legal = game.moves().join(' ');
  const lines = [
    history.length > 0 ? `Partida: ${movesText(history)}` : 'La partida empieza.',
    `Juegas con ${side} y te toca.`,
    `Jugadas legales: ${legal}`,
  ];
  if (rejected.length > 0) {
    lines.push(
      `Ya respondiste ${rejected.map(r => `«${r}»`).join(', ')}, y no es una ` +
        'jugada legal. Elige una de la lista.',
    );
  }
  lines.push('Tu jugada:');
  return [
    {
      role: 'system',
      content:
        'Eres un jugador de ajedrez. Respondes solo con tu jugada en notación ' +
        'algebraica estándar en inglés (K rey, Q dama, R torre, B alfil, ' +
        'N caballo; el peón sin letra), copiada de la lista de jugadas ' +
        'legales. Sin explicaciones.',
    },
    {role: 'user', content: lines.join('\n')},
  ];
}

/**
 * La primera jugada legal que aparezca en la respuesta del modelo, en SAN
 * inglesa o española, con las mismas reglas que la del usuario.
 */
export function parseModelMove(game: Chess, text: string): Move | null {
  const tokens = text
    .replace(/<think>[\s\S]*?<\/think>/g, ' ')
    .split(/[\s,;:"'«»()*`]+/)
    // «12. e4», «12...f6» y también «...f6»: la jugada de negras sin número.
    .map(t => t.replace(/^\d*\.+/, '').replace(/\.+$/, ''))
    .filter(Boolean);
  for (const token of tokens) {
    const parsed = parseUserMove(game, token);
    if ('move' in parsed) {
      return parsed.move;
    }
  }
  return null;
}

/* ─── Turno de la IA ─── */

export interface AiTurn {
  move: Move;
  /** No dio una jugada legal y se jugó una al azar. */
  random: boolean;
  /** Lo que respondió, intento por intento, para el registro. */
  answers: string[];
}

export const AI_ATTEMPTS = 3;

/**
 * Pide la jugada al modelo. `ask` recibe los mensajes y, si el motor la
 * admite, la gramática; devuelve el texto. Nunca deja la partida sin
 * jugada: tras AI_ATTEMPTS respuestas inválidas, una legal al azar.
 */
export async function chooseAiMove(
  game: Chess,
  ask: (messages: ChatMessage[], grammar: string) => Promise<string>,
  random: () => number = Math.random,
): Promise<AiTurn> {
  const answers: string[] = [];
  const grammar = legalMovesGrammar(game);
  for (let attempt = 0; attempt < AI_ATTEMPTS; attempt++) {
    const text = await ask(chessMessages(game, answers), grammar);
    answers.push(text.trim().slice(0, 40));
    const move = parseModelMove(game, text);
    if (move) {
      return {move, random: false, answers};
    }
  }
  const legal = game.moves({verbose: true});
  return {
    move: legal[Math.floor(random() * legal.length)],
    random: true,
    answers,
  };
}

/* ─── Estado ─── */

/** Cómo va la partida, desde el lado del usuario. null si sigue. */
export function gameResult(game: Chess, human: Side): string | null {
  if (game.isCheckmate()) {
    return game.turn() === human ? 'jaque mate · gana la IA' : 'jaque mate · ganaste';
  }
  if (game.isStalemate()) {
    return 'tablas por ahogado';
  }
  if (game.isThreefoldRepetition()) {
    return 'tablas por repetición';
  }
  if (game.isInsufficientMaterial()) {
    return 'tablas por material insuficiente';
  }
  if (game.isDraw()) {
    return 'tablas por la regla de 50 jugadas';
  }
  return null;
}

/** Casillas de destino legales desde `from`. */
export function targetsFrom(game: Chess, from: Square): Square[] {
  return game.moves({square: from, verbose: true}).map(m => m.to);
}

export {Chess};
export type {Move, Square};
