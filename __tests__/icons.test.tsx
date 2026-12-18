/**
 * Los iconos pixel: el de ajustes va en la grilla de 16 del robot.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {StyleSheet} from 'react-native';
import Icon from '../src/components/Icon';

describe('icono de ajustes', () => {
  it('tres barras de 12×1 y una perilla de 3×3 en cada una', () => {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<Icon name="sliders" size={16} tint="#ECECEC" />);
    });
    // A tamaño 16, una unidad de la grilla es un punto.
    const rects = tree.root
      .findAll(n => typeof n.type === 'string')
      .map(n => StyleSheet.flatten(n.props.style))
      .filter(st => st?.backgroundColor === '#ECECEC')
      .map(st => [st.left, st.top, st.width, st.height]);
    expect(rects).toEqual([
      [2, 3, 12, 1],
      [9, 2, 3, 3],
      [2, 8, 12, 1],
      [4, 7, 3, 3],
      [2, 13, 12, 1],
      [10, 12, 3, 3],
    ]);
  });
});
