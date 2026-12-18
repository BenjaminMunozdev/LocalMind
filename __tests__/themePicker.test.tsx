/**
 * El selector de tema de Ajustes y la franja de cada tema.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {View} from 'react-native';
import ThemeBand from '../src/components/ThemeBand';
import ThemePicker from '../src/components/ThemePicker';
import {ThemeProvider} from '../src/components/ThemeProvider';
import {loadThemeId, saveThemeId} from '../src/lib/storage';
import {THEME_IDS, themes} from '../src/theme';

beforeEach(() => saveThemeId('cafe'));

function mountPicker() {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  act(() => {
    tree = ReactTestRenderer.create(
      <ThemeProvider>
        <ThemePicker />
      </ThemeProvider>,
    );
  });
  return tree;
}

const card = (tree: ReactTestRenderer.ReactTestRenderer, id: string) =>
  tree.root.find(n => n.props.testID === `theme-${id}` && n.props.onPress);

describe('selector de tema', () => {
  it('muestra los seis, con su nombre, y marca el activo', () => {
    const tree = mountPicker();
    for (const id of THEME_IDS) {
      expect(card(tree, id).props.accessibilityLabel).toBe(`tema ${themes[id].name}`);
    }
    expect(card(tree, 'cafe').props.accessibilityState).toEqual({selected: true});
    expect(card(tree, 'sumi').props.accessibilityState).toEqual({selected: false});
  });

  it('tocar uno lo aplica al instante y lo guarda', () => {
    const tree = mountPicker();
    act(() => card(tree, 'tsubaki').props.onPress());
    expect(card(tree, 'tsubaki').props.accessibilityState).toEqual({selected: true});
    expect(card(tree, 'cafe').props.accessibilityState).toEqual({selected: false});
    expect(loadThemeId()).toBe('tsubaki');
  });
});

describe('franja', () => {
  const steps = (tree: ReactTestRenderer.ReactTestRenderer) =>
    tree.root.findAllByType(View).filter(v => v.props.style?.[1]?.backgroundColor);

  it('tres tramos con los colores del tema', () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<ThemeBand theme={themes.nami} />);
    });
    expect(steps(tree).map(v => v.props.style[1].backgroundColor)).toEqual(
      themes.nami.band,
    );
  });

  it('café no tiene franja', () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<ThemeBand theme={themes.cafe} />);
    });
    expect(tree.toJSON()).toBeNull();
  });
});
