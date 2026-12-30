/**
 * chess
 *
 * El ajedrez escondido (/ajedrez). La app es el árbitro: chess.js lleva el
 * tablero y las reglas, y el modelo solo elige una jugada. Un modelo pequeño
 * no puede llevar la posición de memoria; si la lleva él, inventa piezas.
 *
 * Al modelo le llegan la partida en notación algebraica y sus jugadas
 * legales, cada una con lo que pasa si la juega (mate, captura, pieza que
 * pierde). Con un .gguf, además, una gramática que solo deja escribir una de
 * ellas: no puede hacer trampa. Con LiteRT o un remoto no hay gramática, así
 * que se lee la primera jugada legal de la respuesta; si no trae ninguna, se
 * le vuelve a preguntar, y al tercer fallo se juega una al azar diciéndolo.
 */

import {Chess, type Move, type PieceSymbol, type Square} from 'chess.js';
import type {ChatMessage} from './chat/types';
import {forModel, tr} from './i18n';

export type Side = 'w' | 'b';

export const sideName = (side: Side): string => tr(side === 'w' ? 'ajedrez.blancas' : 'ajedrez.negras');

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
    return {error: tr('ajedrez.escribe_una_jugada')};
  }
  const legal = game.moves({verbose: true});
  const english = matchMove(legal, text);
  const spanishText = text.replace(/^[RDTAC]/, l => SPANISH_PIECES[l]);
  const spanish =
    spanishText !== text ? matchMove(legal, spanishText) : undefined;

  if (english && spanish && english.san !== spanish.san) {
    return {
      error:
        tr('ajedrez.puede_ser_rey_o_torre', {texto: input.trim(), jugada: spanish.san, jugada2: english.san, de: english.from, a: english.to}),
    };
  }
  const move = english ?? spanish;
  return move ? {move} : {error: tr('ajedrez.no_es_una_jugada_legal', {texto: input.trim()})};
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

/* ─── Lo que pasa con cada jugada ─── */

/*
 * Un modelo pequeño no calcula: no ve que deja la dama colgada ni que le dan
 * mate en una. La app sí puede verlo, y se lo anota a cada jugada legal. El
 * modelo sigue eligiendo; solo deja de elegir a ciegas.
 */

const VALUE: Record<PieceSymbol, number> = {p: 1, n: 3, b: 3, r: 5, q: 9, k: 0};

/** El rey solo captura lo que nadie defiende: como atacante, vale más que todo. */
const KING_AS_ATTACKER = 100;

const PIECE_NAME: Record<PieceSymbol, string> = {
  p: 'el peón',
  n: 'el caballo',
  b: 'el alfil',
  r: 'la torre',
  q: 'la dama',
  k: 'el rey',
};
const PIECE_NAME_EN: Record<PieceSymbol, string> = {
  p: 'the pawn',
  n: 'the knight',
  b: 'the bishop',
  r: 'the rook',
  q: 'the queen',
  k: 'the king',
};
const pieceName = (piece: PieceSymbol) => forModel(PIECE_NAME, PIECE_NAME_EN)[piece];

function other(side: Side): Side {
  return side === 'w' ? 'b' : 'w';
}

interface Exposure {
  /** Lo que se pierde, en peones. */
  loss: number;
  piece?: PieceSymbol;
  square?: Square;
}

/**
 * Lo más valioso que el rival le gana a `side` con una captura, contando que
 * se le recaptura si la pieza está defendida. Es la cuenta de una sola
 * captura: no ve clavadas ni cambios largos, pero alcanza para no regalar
 * piezas. Usa attackers() y no las jugadas del rival, que en Hermes son seis
 * veces más lentas de generar.
 */
function exposure(pos: Chess, side: Side): Exposure {
  const them = other(side);
  let worst: Exposure = {loss: 0};
  const consider = (square: Square, piece: PieceSymbol, attacker: number) => {
    const value = VALUE[piece];
    const loss = pos.isAttacked(square, side) ? value - attacker : value;
    if (loss > worst.loss) {
      worst = {loss, piece, square};
    }
  };
  if (pos.turn() === them && pos.isCheck()) {
    // El rival tiene que salir del jaque: solo cuentan sus capturas legales.
    for (const c of pos.moves({verbose: true})) {
      if (c.captured) {
        consider(c.to, c.captured, c.piece === 'k' ? KING_AS_ATTACKER : VALUE[c.piece]);
      }
    }
    return worst;
  }
  for (const row of pos.board()) {
    for (const cell of row) {
      if (!cell || cell.color !== side || cell.type === 'k') {
        continue;
      }
      const attackers = pos.attackers(cell.square, them);
      if (attackers.length === 0) {
        continue;
      }
      const cheapest = Math.min(
        ...attackers.map(sq => {
          const type = pos.get(sq)?.type ?? 'k';
          return type === 'k' ? KING_AS_ATTACKER : VALUE[type];
        }),
      );
      consider(cell.square, cell.type, cheapest);
    }
  }
  return worst;
}

/**
 * Los mates en una que tendría el rival si le tocara ahora. Se ve dándole el
 * turno en una copia; si quien mueve está en jaque no hay amenaza que mirar:
 * cualquier jugada legal ya sale del jaque.
 */
function mateThreats(game: Chess): Move[] {
  if (game.isCheck()) {
    return [];
  }
  const fen = game.fen().split(' ');
  fen[1] = other(game.turn());
  fen[3] = '-';
  try {
    return new Chess(fen.join(' ')).moves({verbose: true}).filter(m => m.san.endsWith('#'));
  } catch {
    return [];
  }
}

/** Si alguno de los mates amenazados sigue valiendo en `pos`. */
function stillMates(pos: Chess, threats: Move[]): boolean {
  return threats.some(t => {
    try {
      pos.move({from: t.from, to: t.to, promotion: t.promotion});
    } catch {
      return false;
    }
    const mate = pos.isCheckmate();
    pos.undo();
    return mate;
  });
}

export interface MoveAnalysis {
  /** Lo que ya está en juego antes de mover: amenazas de mate, piezas atacadas. */
  warnings: string[];
  /** Cada jugada legal, en el orden de chess.js, con su nota si tiene. */
  moves: {san: string; note: string}[];
}

/**
 * Anota cada jugada legal: mate, captura, corona, jaque, si pierde una pieza,
 * si salva la que estaba atacada y si evita un mate amenazado. Para no
 * repetir la misma nota en treinta jugadas, lo que ya estaba en juego va en
 * `warnings` y solo se marcan las jugadas que lo cambian.
 */
export function analyzeMoves(game: Chess): MoveAnalysis {
  const side = game.turn();
  const before: Exposure = game.isCheck() ? {loss: 0} : exposure(game, side);
  const threats = mateThreats(game);

  const warnings: string[] = [];
  if (threats.length > 0) {
    warnings.push(
      forModel(
        `Te amenazan con mate: ${threats.map(t => t.san).join(', ')}. ` +
          'Solo lo evitan las jugadas marcadas «evita el mate».',
        `You are threatened with mate: ${threats.map(t => t.san).join(', ')}. ` +
          'Only the moves marked "stops the mate" prevent it.',
      ),
    );
  }
  if (before.piece && before.square) {
    warnings.push(
      forModel(
        `Te pueden capturar ${pieceName(before.piece)} de ${before.square}. ` +
          'Solo lo salvan las jugadas marcadas «salva».',
        `They can capture ${pieceName(before.piece)} on ${before.square}. ` +
          'Only the moves marked "saves" save it.',
      ),
    );
  }

  const moves = game.moves({verbose: true}).map(m => {
    if (m.san.endsWith('#')) {
      return {san: m.san, note: 'mate'};
    }
    const notes: string[] = [];
    if (m.captured) {
      notes.push(`${forModel('captura', 'captures')} ${pieceName(m.captured)}`);
    }
    if (m.promotion) {
      notes.push(forModel('corona', 'promotes'));
    }
    if (m.san.endsWith('+')) {
      notes.push(forModel('jaque', 'check'));
    }
    game.move({from: m.from, to: m.to, promotion: m.promotion});
    const after = exposure(game, side);
    const mateStays = threats.length > 0 && stillMates(game, threats);
    game.undo();
    if (threats.length > 0 && !mateStays) {
      notes.push(forModel('evita el mate', 'stops the mate'));
    }
    // La pieza atacada, donde quede: si es la que se movió, en su destino.
    const threatened = m.from === before.square ? m.to : before.square;
    if (before.piece && after.loss < before.loss && after.square !== threatened) {
      notes.push(`${forModel('salva', 'saves')} ${pieceName(before.piece)}`);
    }
    if (after.piece && after.loss > before.loss) {
      notes.push(`${forModel('pierde', 'loses')} ${pieceName(after.piece)}`);
    }
    return {san: m.san, note: notes.join(', ')};
  });
  return {warnings, moves};
}

/**
 * El prompt de una jugada. Va aparte del chat: no lleva su historial ni su
 * system prompt, y la partida crece solo por el final, así que la caché del
 * turno anterior se reutiliza.
 */
export function chessMessages(
  game: Chess,
  rejected: string[] = [],
  analysis: MoveAnalysis = analyzeMoves(game),
): ChatMessage[] {
  const side = game.turn() === 'w' ? forModel('blancas', 'White') : forModel('negras', 'Black');
  const history = game.history();
  const legal = analysis.moves
    .map(m => (m.note ? `${m.san} (${m.note})` : m.san))
    .join(', ');
  const lines = [
    history.length > 0
      ? `${forModel('Partida', 'Game')}: ${movesText(history)}`
      : forModel('La partida empieza.', 'The game begins.'),
    forModel(`Juegas con ${side} y te toca.`, `You play ${side} and it is your turn.`),
    ...analysis.warnings,
    `${forModel('Jugadas legales', 'Legal moves')}: ${legal}`,
  ];
  if (rejected.length > 0) {
    lines.push(
      forModel(
        `Ya respondiste ${rejected.map(r => `«${r}»`).join(', ')}, y no es una ` +
          'jugada legal. Elige una de la lista.',
        `You already answered ${rejected.map(r => `"${r}"`).join(', ')}, and it is not a ` +
          'legal move. Choose one from the list.',
      ),
    );
  }
  lines.push(forModel('Tu jugada:', 'Your move:'));
  return [
    {
      role: 'system',
      content: forModel(
        'Eres un jugador de ajedrez. Respondes solo con tu jugada en notación ' +
        'algebraica estándar en inglés (K rey, Q dama, R torre, B alfil, ' +
        'N caballo; el peón sin letra), copiada de la lista de jugadas ' +
        'legales. Entre paréntesis va lo que pasa con cada jugada: si da ' +
        'mate, qué captura, qué pieza pierdes o salvas. Busca el mate, gana ' +
        'piezas y no regales las tuyas. Escribe solo la jugada, sin el ' +
        'paréntesis ni explicaciones.',
        'You are a chess player. You answer only with your move in standard ' +
        'algebraic notation (K king, Q queen, R rook, B bishop, N knight; the ' +
        'pawn without a letter), copied from the list of legal moves. In ' +
        'parentheses is what happens with each move: whether it mates, what ' +
        'it captures, which piece you lose or save. Look for mate, win pieces ' +
        'and do not give yours away. Write only the move, without the ' +
        'parentheses or explanations.',
      ),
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
  /** Lo que tardó en anotar las jugadas, para el registro. */
  analysisMs: number;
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
  const started = Date.now();
  const analysis = analyzeMoves(game);
  const analysisMs = Date.now() - started;
  for (let attempt = 0; attempt < AI_ATTEMPTS; attempt++) {
    const text = await ask(chessMessages(game, answers, analysis), grammar);
    answers.push(text.trim().slice(0, 40));
    const move = parseModelMove(game, text);
    if (move) {
      return {move, random: false, answers, analysisMs};
    }
  }
  const legal = game.moves({verbose: true});
  return {
    move: legal[Math.floor(random() * legal.length)],
    random: true,
    answers,
    analysisMs,
  };
}

/* ─── Estado ─── */

/** Cómo va la partida, desde el lado del usuario. null si sigue. */
export function gameResult(game: Chess, human: Side): string | null {
  if (game.isCheckmate()) {
    return game.turn() === human ? tr('ajedrez.jaque_mate_gana_la_ia') : tr('ajedrez.jaque_mate_ganaste');
  }
  if (game.isStalemate()) {
    return tr('ajedrez.tablas_por_ahogado');
  }
  if (game.isThreefoldRepetition()) {
    return tr('ajedrez.tablas_por_repeticion');
  }
  if (game.isInsufficientMaterial()) {
    return tr('ajedrez.tablas_por_material_insuficiente');
  }
  if (game.isDraw()) {
    return tr('ajedrez.tablas_por_la_regla_de');
  }
  return null;
}

/** Casillas de destino legales desde `from`. */
export function targetsFrom(game: Chess, from: Square): Square[] {
  return game.moves({square: from, verbose: true}).map(m => m.to);
}

export {Chess};
export type {Move, Square};
