/**
 * Chess — el ajedrez escondido. Se abre escribiendo /ajedrez en el chat.
 *
 * Minimalista a propósito: la cabecera de Ajustes, el tablero, la partida en
 * una línea y un campo para escribir jugadas. Se juega tocando pieza y
 * casilla, o escribiendo (e4, Cf3, Nf3, g1f3). La lógica está en lib/chess.
 */

import {useCallback, useEffect, useRef, useState} from 'react';
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {UseLlamaModel} from '../hooks/useLlamaModel';
import {
  Chess,
  chooseAiMove,
  gameResult,
  movesText,
  parseUserMove,
  PIECE_GLYPH,
  SIDE_NAME,
  targetsFrom,
  type Move,
  type Side,
  type Square,
} from '../lib/chess';
import {
  chessBoard,
  color,
  fontFamily,
  hairline,
  metric,
  radius,
  space,
  type,
} from '../theme';

const BOARD = chessBoard;

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

/** Algo de variedad sin que juegue al azar. */
const AI_TEMPERATURE = 0.6;
/** La jugada más larga en SAN ("exd8=Q+") cabe de sobra. */
const AI_MAX_TOKENS = 12;

export default function ChessScreen({
  llm,
  onClose,
}: {
  llm: UseLlamaModel;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const {width} = useWindowDimensions();
  const gameRef = useRef(new Chess());
  const game = gameRef.current;
  // chess.js muta en sitio: un contador fuerza el render tras cada jugada.
  const [, setVersion] = useState(0);
  const [human, setHuman] = useState<Side>('w');
  const [selected, setSelected] = useState<Square | null>(null);
  const [last, setLast] = useState<{from: Square; to: Square} | null>(null);
  const [thinking, setThinking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [aiFailed, setAiFailed] = useState(false);
  const [draft, setDraft] = useState('');

  // Cada partida tiene su número: una respuesta que llega tarde, de una
  // partida que ya se abandonó, no se juega en la nueva.
  const gameIdRef = useRef(0);
  const mountedRef = useRef(true);
  const thinkingRef = useRef(false);
  // Salir con el botón atrás también corta la consulta en curso.
  const stopRef = useRef(llm.stopGeneration);
  stopRef.current = llm.stopGeneration;
  useEffect(
    () => () => {
      mountedRef.current = false;
      if (thinkingRef.current) {
        stopRef.current();
      }
    },
    [],
  );

  const result = gameResult(game, human);
  const aiToMove = result === null && game.turn() !== human;
  const modelReady = llm.status === 'ready';

  const play = useCallback(
    (move: Move) => {
      game.move(move.san);
      setLast({from: move.from, to: move.to});
      setSelected(null);
      setVersion(v => v + 1);
    },
    [game],
  );

  /* ─── Turno de la IA ─── */

  const askAi = useCallback(async () => {
    thinkingRef.current = true;
    setThinking(true);
    setAiFailed(false);
    const id = gameIdRef.current;
    try {
      const turn = await chooseAiMove(game, async (messages, grammar) => {
        const reply = await llm.completeAside({
          messages,
          temperature: AI_TEMPERATURE,
          enableThinking: false,
          grammar,
          maxTokens: AI_MAX_TOKENS,
        });
        return reply.content;
      });
      if (!mountedRef.current || id !== gameIdRef.current) {
        return;
      }
      console.info(
        `[ajedrez] ${turn.move.san}${turn.random ? ' al azar' : ''} · ` +
          `respuestas: ${turn.answers.map(a => `«${a}»`).join(' ')}`,
      );
      play(turn.move);
      setNotice(
        turn.random
          ? `la IA no dio una jugada válida (respondió «${turn.answers[0]}»): ` +
              `se jugó ${turn.move.san} al azar`
          : null,
      );
    } catch (err: any) {
      if (mountedRef.current && id === gameIdRef.current) {
        setAiFailed(true);
        setNotice(`no se pudo pedir la jugada: ${err?.message ?? 'error'}`);
      }
    } finally {
      thinkingRef.current = false;
      if (mountedRef.current) {
        setThinking(false);
      }
    }
  }, [game, llm, play]);

  useEffect(() => {
    if (aiToMove && modelReady && !aiFailed && !thinkingRef.current) {
      askAi();
    }
  }, [aiToMove, modelReady, aiFailed, askAi]);

  /* ─── Jugadas del usuario ─── */

  const canPlay = result === null && !aiToMove && !thinking;

  const onSquare = useCallback(
    (square: Square) => {
      if (!canPlay) {
        return;
      }
      if (selected) {
        const move = game
          .moves({square: selected, verbose: true})
          .find(m => m.to === square && (!m.promotion || m.promotion === 'q'));
        if (move) {
          setNotice(null);
          play(move);
          return;
        }
      }
      const piece = game.get(square);
      setSelected(piece && piece.color === human && square !== selected ? square : null);
    },
    [canPlay, selected, game, human, play],
  );

  const submit = useCallback(() => {
    if (!canPlay || !draft.trim()) {
      return;
    }
    const parsed = parseUserMove(game, draft);
    if ('error' in parsed) {
      setNotice(parsed.error);
      return;
    }
    setDraft('');
    setNotice(null);
    play(parsed.move);
  }, [canPlay, draft, game, play]);

  const newGame = useCallback(
    (side: Side) => {
      gameIdRef.current += 1;
      if (thinkingRef.current) {
        llm.stopGeneration();
      }
      gameRef.current.reset();
      setHuman(side);
      setSelected(null);
      setLast(null);
      setNotice(null);
      setAiFailed(false);
      setDraft('');
      setVersion(v => v + 1);
    },
    [llm],
  );

  const close = useCallback(() => {
    gameIdRef.current += 1;
    if (thinkingRef.current) {
      llm.stopGeneration();
    }
    onClose();
  }, [llm, onClose]);

  /* ─── Tablero ─── */

  // El marco se lleva su relleno y su borde a cada lado.
  const boardSize = Math.min(
    width - (space.screen + BOARD.framePad + hairline) * 2,
    480,
  );
  const cell = boardSize / 8;
  const ranks = human === 'w' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const files = human === 'w' ? FILES : [...FILES].reverse();
  const targets = selected ? targetsFrom(game, selected) : [];

  const status =
    result ??
    (thinking
      ? 'la IA piensa…'
      : aiToMove
      ? modelReady
        ? 'turno de la IA'
        : 'sin modelo listo: carga uno desde el chat'
      : `${game.isCheck() ? 'jaque · ' : ''}te toca con ${SIDE_NAME[human]}`);

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>
      <StatusBar barStyle="light-content" backgroundColor={color.bg.app} />

      <View style={s.header}>
        <View style={s.headerRow}>
          <Text style={s.title}>ajedrez</Text>
          <Pressable
            testID="chess-close"
            onPress={close}
            hitSlop={space.unit * 3}
            style={s.action}>
            <Text style={s.actionText}>cerrar</Text>
          </Pressable>
        </View>
        <Text style={s.headerMeta} numberOfLines={1} testID="chess-status">
          {status}
        </Text>
      </View>

      <ScrollView
        style={s.fill}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View style={s.frame}>
          <View style={{width: boardSize, height: boardSize}}>
            {ranks.map(rank => (
              <View key={rank} style={s.rank}>
                {files.map(file => {
                  const sq = `${file}${rank}` as Square;
                  const piece = game.get(sq);
                  const light = (FILES.indexOf(file) + rank) % 2 === 1;
                  const isLast = last && (last.from === sq || last.to === sq);
                  return (
                    <Pressable
                      key={sq}
                      testID={`sq-${sq}`}
                      onPress={() => onSquare(sq)}
                      style={[{width: cell, height: cell}, s.cell]}>
                      <View
                        style={[
                          s.tile,
                          {backgroundColor: light ? BOARD.light : BOARD.dark},
                          isLast && s.lastMove,
                          selected === sq && s.selected,
                        ]}>
                        {piece && (
                          <Text
                            style={[
                              s.piece,
                              {
                                fontSize: cell * BOARD.pieceScale,
                                lineHeight: cell - BOARD.gap,
                              },
                              piece.color === 'w' ? s.whitePiece : s.blackPiece,
                            ]}>
                            {PIECE_GLYPH[piece.type]}
                          </Text>
                        )}
                        {targets.includes(sq) && (
                          <View
                            style={[
                              s.dot,
                              {
                                width: cell * 0.26,
                                height: cell * 0.26,
                                borderRadius: cell * 0.13,
                              },
                            ]}
                          />
                        )}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        </View>

        <Text style={s.moves} testID="chess-moves">
          {game.history().length > 0 ? movesText(game.history()) : 'sin jugadas'}
        </Text>

        {notice && (
          <Text style={s.notice} testID="chess-notice">
            {notice}
          </Text>
        )}
        {aiFailed && (
          <Pressable
            testID="chess-retry"
            onPress={() => setAiFailed(false)}
            style={s.action}>
            <Text style={s.link}>reintentar</Text>
          </Pressable>
        )}

        <View style={s.inputRow}>
          <TextInput
            testID="chess-input"
            style={s.input}
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={submit}
            editable={canPlay}
            placeholder="e4, Cf3, g1f3…"
            placeholderTextColor={color.text.disabled}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="send"
          />
          <Pressable
            testID="chess-play"
            onPress={submit}
            disabled={!canPlay}
            hitSlop={space.unit * 2}
            style={s.action}>
            <Text style={[s.link, !canPlay && s.linkOff]}>jugar</Text>
          </Pressable>
        </View>

        <View style={s.newRow}>
          <Text style={s.newLabel}>nueva partida con</Text>
          {(['w', 'b'] as Side[]).map(side => (
            <Pressable
              key={side}
              testID={`chess-new-${side}`}
              onPress={() => newGame(side)}
              hitSlop={space.unit * 2}
              style={s.action}>
              <Text style={s.link}>{SIDE_NAME[side]}</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, backgroundColor: color.bg.app},
  fill: {flex: 1},
  content: {
    alignItems: 'center',
    paddingHorizontal: space.screen,
    paddingTop: space.screen,
    paddingBottom: space.screen * 2,
  },

  header: {
    paddingHorizontal: space.screen,
    paddingTop: metric.header.top,
    paddingBottom: metric.header.bottomLoose,
    borderBottomWidth: hairline,
    borderBottomColor: color.border.subtle,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    minHeight: space.touch,
  },
  title: {...type.headerTitle, color: color.text.primary},
  action: {justifyContent: 'center', minHeight: space.touch},
  actionText: {...type.label, color: color.text.secondary},
  headerMeta: {
    ...type.label,
    color: color.text.tertiary,
    marginTop: metric.header.metaTop,
  },

  frame: {
    padding: BOARD.framePad,
    borderWidth: hairline,
    borderColor: color.border.subtle,
    borderRadius: BOARD.frameRadius,
  },
  rank: {flexDirection: 'row'},
  // La casilla entera se toca; la baldosa deja el hueco entre casillas.
  cell: {padding: BOARD.gap / 2},
  tile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: BOARD.tileRadius,
  },
  lastMove: {backgroundColor: BOARD.lastMove},
  selected: {backgroundColor: BOARD.selected},
  piece: {textAlign: 'center', includeFontPadding: false},
  whitePiece: {color: BOARD.whitePiece},
  blackPiece: {color: BOARD.blackPiece},
  dot: {position: 'absolute', backgroundColor: BOARD.dot},

  moves: {
    ...type.mono,
    color: color.text.secondary,
    alignSelf: 'stretch',
    marginTop: space.screen,
  },
  notice: {
    ...type.label,
    color: color.text.tertiary,
    alignSelf: 'stretch',
    marginTop: space.unit * 2,
  },
  link: {...type.button, color: color.text.primary},
  linkOff: {color: color.text.disabled},

  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    gap: space.unit * 3,
    marginTop: space.screen,
  },
  input: {
    ...type.input,
    flex: 1,
    color: color.text.primary,
    backgroundColor: color.bg.input,
    borderRadius: radius.pill,
    paddingHorizontal: space.screen,
    paddingVertical: space.unit * 2,
  },

  newRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    gap: space.unit * 3,
    marginTop: space.unit * 2,
  },
  newLabel: {...type.label, color: color.text.tertiary, fontFamily: fontFamily.regular},
});
