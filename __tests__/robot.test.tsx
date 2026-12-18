/**
 * El robot del menú: su dibujo, la animación en reposo y el movimiento
 * reducido.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {AccessibilityInfo, Animated, StyleSheet} from 'react-native';
import Robot from '../src/components/Robot';
import {layout} from '../src/theme';

const U = layout.robot.size / layout.robot.grid;

let reduceListener: ((on: boolean) => void) | null = null;
const start = jest.fn();
const stop = jest.fn();

beforeEach(() => {
  start.mockClear();
  stop.mockClear();
  reduceListener = null;
  jest.spyOn(Animated, 'loop').mockImplementation(
    () => ({start, stop, reset: jest.fn()}) as unknown as Animated.CompositeAnimation,
  );
  jest
    .spyOn(AccessibilityInfo, 'addEventListener')
    .mockImplementation((_event: any, handler: any) => {
      reduceListener = handler;
      return {remove: jest.fn()} as any;
    });
});

afterEach(() => jest.restoreAllMocks());

async function mount(reduce: boolean) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduce);
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(<Robot tint="#E8D9C8" />);
  });
  return tree;
}

/** Los estilos planos de cada View que pinta algo. */
function painted(tree: ReactTestRenderer.ReactTestRenderer) {
  return tree.root
    .findAll(n => typeof n.type === 'string')
    .map(n => StyleSheet.flatten(n.props.style) ?? {})
    .filter(st => st.borderColor === '#E8D9C8' || st.backgroundColor === '#E8D9C8');
}

describe('robot', () => {
  it('un marco de (2,2) a (14,14) y dos ojos de 1×1 en y=11', async () => {
    const tree = await mount(false);
    const shapes = painted(tree);
    const frame = shapes.find(st => st.borderWidth === U);
    expect(frame).toMatchObject({left: 2 * U, top: 2 * U, width: 12 * U, height: 12 * U});
    const eyes = shapes.filter(st => st.backgroundColor === '#E8D9C8' && st.width === U);
    expect(eyes.map(st => [st.left, st.top]).sort()).toEqual(
      [
        [4 * U, 11 * U],
        [11 * U, 11 * U],
      ].sort(),
    );
  });

  it('en reposo anima en un ciclo, y para al desmontarse', async () => {
    const tree = await mount(false);
    expect(start).toHaveBeenCalled();
    act(() => tree.unmount());
    expect(stop).toHaveBeenCalled();
  });

  it('con movimiento reducido se queda quieto, y escucha el cambio', async () => {
    await mount(true);
    expect(start).not.toHaveBeenCalled();
    act(() => reduceListener?.(false));
    expect(start).toHaveBeenCalledTimes(1);
    act(() => reduceListener?.(true));
    expect(stop).toHaveBeenCalled();
  });
});
