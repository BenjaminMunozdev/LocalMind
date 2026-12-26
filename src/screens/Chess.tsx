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
  sideName,
  targetsFrom,
  type Move,
  type Side,
  type Square,
} from '../lib/chess';
import {useStyles, useTheme} from '../components/ThemeProvider';
import {
  chessBoard,
  fontFamily,
  hairline,
  metric,
  space,
  type,
  type Theme,
} from '../theme';
import {tr} from '../lib/i18n';

const BOARD = chessBoard;

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

/** Baja: con las jugadas anotadas, conviene que elija la que cree mejor. */
const AI_TEMPERATURE = 0.2;
/** La jugada más larga en SAN ("exd8=Q+") cabe de sobra. */
const AI_MAX_TOKENS = 12;

export default function ChessScreen({
  llm,
  onClose,
}: {
  llm: UseLlamaModel;
  onClose: () => void;
}) {
  const s = useStyles(makeStyles);
  const theme = useTheme();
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
          `respuestas: ${turn.answers.map(a => `«${a}»`).join(' ')} · ` +
          `notas ${turn.analysisMs} ms`,
      );
      play(turn.move);
      setNotice(
        turn.random
          ? tr('ajedrez.la_ia_no_dio_una', {respuesta: turn.answers[0], jugada: turn.move.san})
          : null,
      );
    } catch (err: any) {
      if (mountedRef.current && id === gameIdRef.current) {
        setAiFailed(true);
        setNotice(tr('ajedrez.no_se_pudo_pedir_la', {motivo: err?.message ?? 'error'}));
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

  const boardSize = Math.min(width - space.screen * 2, 480);
  const cell = boardSize / 8;
  const ranks = human === 'w' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
  const files = human === 'w' ? FILES : [...FILES].reverse();
  const targets = selected ? targetsFrom(game, selected) : [];

  // Cargando no es lo mismo que sin modelo: al terminar, la IA juega sola.
  const modelNote =
    llm.status === 'loading'
      ? tr('ajedrez.cargando', {modelo: llm.modelName ?? tr('comun.el_modelo')})
      : tr('ajedrez.sin_modelo_cargalo_desde_el');
  const status =
    result ??
    (thinking
      ? tr('ajedrez.la_ia_piensa')
      : aiToMove
      ? modelReady
        ? tr('ajedrez.turno_de_la_ia')
        : modelNote
      : tr('ajedrez.te_toca_con', {jaque: game.isCheck() ? tr('ajedrez.jaque') : '', color: sideName(human), nota: (modelReady ? '' : ` · ${modelNote}`)}));

  return (
    <View style={[s.root, {paddingTop: insets.top}]}>

      <View style={s.header}>
        <View style={s.headerRow}>
          <Text style={s.title}>{tr('ajedrez.ajedrez')}</Text>
          <Pressable
            testID="chess-close"
            onPress={close}
            hitSlop={space.unit * 3}
            style={s.action}>
            <Text style={s.actionText}>{tr('comun.cerrar')}</Text>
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
        <View
          style={[
            s.board,
            {width: boardSize, height: boardSize, borderRadius: cell * BOARD.tileRadiusScale},
          ]}>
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
                    style={{width: cell, height: cell}}>
                    <View
                      style={[
                        s.tile,
                        {borderRadius: cell * BOARD.tileRadiusScale},
                        light && s.lightTile,
                        isLast && s.lastMove,
                        selected === sq && s.selected,
                      ]}>
                      {piece && (
                        <PieceGlyph
                          glyph={PIECE_GLYPH[piece.type]}
                          black={piece.color === 'b'}
                          cell={cell}
                        />
                      )}
                      {targets.includes(sq) && (
                        <View
                          style={[
                            s.dot,
                            {
                              width: cell * 0.24,
                              height: cell * 0.24,
                              borderRadius: cell * 0.12,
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

        <Text style={s.moves} testID="chess-moves">
          {game.history().length > 0 ? movesText(game.history()) : tr('ajedrez.sin_jugadas')}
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
            <Text style={s.link}>{tr('ajedrez.reintentar')}</Text>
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
            placeholder={tr('ajedrez.e4_cf3_g1f3')}
            placeholderTextColor={theme.text.disabled}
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
            <Text style={[s.link, !canPlay && s.linkOff]}>{tr('ajedrez.jugar')}</Text>
          </Pressable>
        </View>

        <View style={s.newRow}>
          <Text style={s.newLabel}>{tr('ajedrez.nueva_partida_con')}</Text>
          {(['w', 'b'] as Side[]).map(side => (
            <Pressable
              key={side}
              testID={`chess-new-${side}`}
              onPress={() => newGame(side)}
              hitSlop={space.unit * 2}
              style={s.action}>
              <Text style={s.link}>{sideName(side)}</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

/* ─── Piezas ─── */

/** Ocho direcciones: las copias corridas dibujan el borde de las negras. */
const OUTLINE = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

/**
 * Una pieza. Las negras van en negro con borde blanco: una fuente no trae
 * contorno, así que se dibuja la misma pieza en blanco corrida un poco hacia
 * cada lado, y la negra encima.
 */
function PieceGlyph({
  glyph,
  black,
  cell,
}: {
  glyph: string;
  black: boolean;
  cell: number;
}) {
  const s = useStyles(makeStyles);
  const size = {fontSize: cell * BOARD.pieceScale, lineHeight: cell};
  return (
    <View style={s.fillCell} pointerEvents="none">
      {black &&
        OUTLINE.map(([dx, dy]) => (
          <Text
            key={`${dx}${dy}`}
            style={[
              s.piece,
              s.pieceCopy,
              size,
              s.blackOutline,
              {
                transform: [
                  {translateX: dx * BOARD.outline},
                  {translateY: dy * BOARD.outline},
                ],
              },
            ]}>
            {glyph}
          </Text>
        ))}
      <Text
        style={[
          s.piece,
          s.pieceCopy,
          size,
          black ? s.blackPiece : s.whitePiece,
        ]}>
        {glyph}
      </Text>
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: t.bg.app},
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
      borderBottomColor: t.border.subtle,
    },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      minHeight: space.touch,
    },
    title: {...type.headerTitle, color: t.text.primary},
    action: {justifyContent: 'center', minHeight: space.touch},
    actionText: {...type.label, color: t.text.secondary},
    headerMeta: {
      ...type.label,
      color: t.text.tertiary,
      marginTop: metric.header.metaTop,
    },

    board: {backgroundColor: BOARD.background, overflow: 'hidden'},
    rank: {flexDirection: 'row'},
    tile: {flex: 1, alignItems: 'center', justifyContent: 'center'},
    lightTile: {backgroundColor: BOARD.tile},
    lastMove: {backgroundColor: BOARD.lastMove},
    selected: {backgroundColor: BOARD.selected},
    piece: {
      fontFamily: BOARD.font,
      textAlign: 'center',
      includeFontPadding: false,
    },
    pieceCopy: {position: 'absolute', left: 0, right: 0, top: 0},
    fillCell: {...StyleSheet.absoluteFill},
    whitePiece: {color: BOARD.whitePiece},
    blackPiece: {color: BOARD.blackPiece},
    blackOutline: {color: BOARD.blackOutline},
    dot: {position: 'absolute', backgroundColor: BOARD.dot},

    moves: {
      ...type.mono,
      color: t.text.secondary,
      alignSelf: 'stretch',
      marginTop: space.screen,
    },
    notice: {
      ...type.label,
      color: t.text.tertiary,
      alignSelf: 'stretch',
      marginTop: space.unit * 2,
    },
    link: {...type.button, color: t.text.primary},
    linkOff: {color: t.text.disabled},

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
      color: t.text.primary,
      backgroundColor: t.bg.input,
      borderRadius: t.radii.pill,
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
    newLabel: {...type.label, color: t.text.tertiary, fontFamily: fontFamily.regular},
  });
