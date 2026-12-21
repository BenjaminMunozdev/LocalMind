import React, {type ReactNode} from 'react';
import {Linking, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useStyles} from './ThemeProvider';
import {copyText} from '../lib/clipboard';
import type {Align, ListItem, MdBlock} from '../lib/markdown/blocks';
import type {Span} from '../lib/segments';
import {
  fontFamily,
  hairline,
  layout,
  proseType,
  radius,
  space,
  type,
  type Theme,
} from '../theme';

const md = layout.markdown;

/** Viñeta de cada nivel de una lista. */
const BULLETS = ['•', '◦', '▪'];

/**
 * La prosa de una respuesta, ya partida en bloques (lib/markdown/blocks).
 * `tail` va pegado al final del último texto: el cursor mientras escribe.
 */
export default function Markdown({
  blocks,
  tail,
}: {
  blocks: MdBlock[];
  tail?: ReactNode;
}) {
  const s = useStyles(makeStyles);
  const lastIndex = blocks.length - 1;
  const last = blocks[lastIndex];
  // La tabla y el separador no tienen texto al final donde poner el cursor.
  const tailOutside = tail && (last?.kind === 'table' || last?.kind === 'rule');
  return (
    <View>
      {blocks.map((block, i) => (
        <View key={i} style={i > 0 ? s.gap : null}>
          <Block block={block} tail={i === lastIndex && !tailOutside ? tail : null} />
        </View>
      ))}
      {tailOutside ? <Text style={[s.body, s.gutter]}>{tail}</Text> : null}
    </View>
  );
}

function Block({block, tail}: {block: MdBlock; tail: ReactNode}) {
  const s = useStyles(makeStyles);
  switch (block.kind) {
    case 'paragraph':
      return (
        <Text style={[s.body, s.gutter]}>
          <Spans spans={block.spans} />
          {tail}
        </Text>
      );
    case 'heading':
      return (
        <Text
          accessibilityRole="header"
          style={[
            block.level === 1 ? s.h1 : block.level === 2 ? s.h2 : s.h3,
            s.gutter,
            s.headingTop,
          ]}>
          <Spans spans={block.spans} />
          {tail}
        </Text>
      );
    case 'quote':
      return (
        <View style={[s.gutter]}>
          <View style={s.quote}>
            <Text style={s.quoteText}>
              <Spans spans={block.spans} />
              {tail}
            </Text>
          </View>
        </View>
      );
    case 'rule':
      return <View style={s.rule} />;
    case 'math':
      return (
        <Text style={[block.text ? s.mathBlock : s.mathRaw, s.gutter]}>
          {block.text ?? block.tex}
          {tail}
        </Text>
      );
    case 'list':
      return (
        <View style={s.gutter}>
          {block.items.map((item, i) => (
            <Item
              key={i}
              item={item}
              first={i === 0}
              tail={i === block.items.length - 1 ? tail : null}
            />
          ))}
        </View>
      );
    case 'table':
      return <Table align={block.align} header={block.header} rows={block.rows} />;
  }
}

function Item({item, first, tail}: {item: ListItem; first: boolean; tail: ReactNode}) {
  const s = useStyles(makeStyles);
  const marker =
    item.checked !== null
      ? item.checked
        ? '☑'
        : '☐'
      : item.number !== null
        ? `${item.number}.`
        : BULLETS[item.depth % BULLETS.length];
  return (
    <View
      style={[
        s.item,
        first ? null : s.itemGap,
        {paddingLeft: item.depth * md.indent},
      ]}>
      <Text style={s.marker}>{marker}</Text>
      <Text style={[s.body, s.itemText, item.checked ? s.done : null]}>
        <Spans spans={item.spans} />
        {tail}
      </Text>
    </View>
  );
}

/** Lo que mide un texto en caracteres, para el ancho de la columna. */
function lengthOf(spans: Span[]): number {
  return spans.reduce(
    (n, span) => n + (span.kind === 'math' ? (span.text ?? span.tex) : span.text).length,
    0,
  );
}

/**
 * Tabla: cuadrícula con la cabecera en semibold. Cada columna mide su texto
 * más largo (con tope); si no cabe en la pantalla, se desplaza de lado.
 */
function Table({
  align,
  header,
  rows,
}: {
  align: Align[];
  header: Span[][];
  rows: Span[][][];
}) {
  const s = useStyles(makeStyles);
  const widths = header.map((cell, c) => {
    const chars = Math.max(lengthOf(cell), ...rows.map(row => lengthOf(row[c])));
    const clamped = Math.min(md.colMaxChars, Math.max(md.colMinChars, chars));
    return clamped * md.charWidth + 2 * md.cellPadX;
  });
  const renderRow = (cells: Span[][], head: boolean, key: number) => (
    <View key={key} style={[s.row, key > 0 ? s.rowLine : null, head ? s.headRow : null]}>
      {cells.map((cell, c) => (
        <View key={c} style={[s.cell, c > 0 ? s.cellLine : null, {width: widths[c]}]}>
          <Text style={[head ? s.headText : s.cellText, {textAlign: align[c]}]}>
            <Spans spans={cell} />
          </Text>
        </View>
      ))}
    </View>
  );
  return (
    <ScrollView
      horizontal
      testID="md-table"
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={s.gutter}>
      <View style={s.table}>
        {renderRow(header, true, 0)}
        {rows.map((row, r) => renderRow(row, false, r + 1))}
      </View>
    </ScrollView>
  );
}

function Spans({spans}: {spans: Span[]}) {
  return (
    <>
      {spans.map((span, i) => (
        <InlineSpan key={i} span={span} />
      ))}
    </>
  );
}

/** Un tramo de la prosa: texto suelto o anidado con su estilo. */
function InlineSpan({span}: {span: Span}) {
  const s = useStyles(makeStyles);
  switch (span.kind) {
    case 'plain':
      return <>{span.text}</>;
    case 'link':
      // Tocar abre el navegador, como las fuentes de búsqueda; mantener
      // pulsado copia la dirección.
      return (
        <Text
          style={s.link}
          accessibilityRole="link"
          onPress={() => Linking.openURL(span.url).catch(() => {})}
          onLongPress={() => copyText(span.url)}>
          {span.text}
        </Text>
      );
    case 'math':
      // Lo que no se supo convertir se ve tal cual, en mono.
      return span.text !== null ? <>{span.text}</> : <Text style={s.code}>{span.tex}</Text>;
    default:
      return <Text style={s[span.kind]}>{span.text}</Text>;
  }
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    gutter: {paddingHorizontal: space.screen},
    gap: {marginTop: md.blockGap},
    body: {...type.body, color: t.text.primary},
    // Markdown en línea dentro de `body`: heredan tamaño y color.
    strong: {fontFamily: fontFamily.semibold},
    em: {fontStyle: 'italic'},
    strike: {textDecorationLine: 'line-through'},
    code: {fontFamily: fontFamily.mono, backgroundColor: t.bg.input},
    link: {textDecorationLine: 'underline'},
    h1: {...proseType.h1, color: t.text.primary},
    h2: {...proseType.h2, color: t.text.primary},
    h3: {...proseType.h3, color: t.text.primary},
    headingTop: {marginTop: md.headingTop},
    quote: {
      borderLeftWidth: md.quoteBar,
      borderLeftColor: t.border.subtle,
      paddingLeft: md.quotePad,
    },
    quoteText: {...type.body, color: t.text.secondary},
    rule: {
      height: hairline,
      marginHorizontal: space.screen,
      backgroundColor: t.border.subtle,
    },
    mathBlock: {...type.body, color: t.text.primary, textAlign: 'center'},
    mathRaw: {...type.mono, color: t.code, textAlign: 'center'},
    item: {flexDirection: 'row'},
    itemGap: {marginTop: md.itemGap},
    marker: {...type.body, color: t.text.secondary, width: md.marker},
    itemText: {flex: 1},
    done: {color: t.text.tertiary},
    table: {
      borderWidth: hairline,
      borderColor: t.border.subtle,
      borderRadius: radius.listItem,
      overflow: 'hidden',
    },
    row: {flexDirection: 'row'},
    rowLine: {borderTopWidth: hairline, borderTopColor: t.border.subtle},
    headRow: {backgroundColor: t.bg.card},
    cell: {paddingHorizontal: md.cellPadX, paddingVertical: md.cellPadY},
    cellLine: {borderLeftWidth: hairline, borderLeftColor: t.border.subtle},
    headText: {...type.secondary, fontFamily: fontFamily.semibold, color: t.text.primary},
    cellText: {...type.secondary, color: t.text.primary},
  });
