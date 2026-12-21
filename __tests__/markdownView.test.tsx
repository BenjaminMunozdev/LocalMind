/**
 * La vista del markdown: tabla en cuadrícula, enlaces que abren el
 * navegador y copian al mantener pulsado, y el cursor al final del texto.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {Linking, Text} from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import {ThemeProvider} from '../src/components/ThemeProvider';
import Markdown from '../src/components/Markdown';
import {splitBlocks} from '../src/lib/markdown/blocks';

async function render(text: string, tail?: React.ReactNode) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(
      <ThemeProvider>
        <Markdown blocks={splitBlocks(text)} tail={tail} />
      </ThemeProvider>,
    );
  });
  return tree;
}

/** El texto que dibuja un nodo, ya renderizado. */
function shown(node: ReactTestRenderer.ReactTestInstance | string): string {
  return typeof node === 'string' ? node : node.children.map(shown).join('');
}

/** Los textos de la pantalla (los de más afuera contienen a los de dentro). */
const texts = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAllByType(Text).map(shown);

it('la tabla se dibuja en filas, con columnas del mismo ancho en cada fila', async () => {
  const tree = await render('| a | bastante largo |\n|---|---|\n| 1 | 2 |');
  const table = tree.root.findByProps({testID: 'md-table'});
  expect(table.props.horizontal).toBe(true);
  const width = (label: string) =>
    tree.root
      .findAll(n => n.type === Text && shown(n) === label)[0]
      .parent!.props.style.find((st: any) => st && st.width).width;
  expect(width('bastante largo')).toBe(width('2'));
  expect(width('bastante largo')).toBeGreaterThan(width('a'));
});

it('tocar un enlace abre el navegador; mantenerlo pulsado copia la dirección', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const tree = await render('ver [la guía](https://ejemplo.org)');
  const link = tree.root.find(n => n.props.accessibilityRole === 'link');
  await ReactTestRenderer.act(async () => link.props.onPress());
  expect(open).toHaveBeenCalledWith('https://ejemplo.org');
  await ReactTestRenderer.act(async () => link.props.onLongPress());
  expect(Clipboard.setString).toHaveBeenCalledWith('https://ejemplo.org');
});

it('el cursor va pegado al último elemento de una lista', async () => {
  const tree = await render('- uno\n- dos', <Text testID="caret">▊</Text>);
  expect(texts(tree)).toContain('dos▊');
});

it('una fórmula que no se entiende queda tal cual', async () => {
  const tree = await render('mira $\\begin{x}$ y $\\alpha_1$');
  // La que no se entiende va aparte, en mono; la otra, convertida.
  expect(texts(tree)).toEqual(['mira \\begin{x} y α₁', '\\begin{x}']);
});
