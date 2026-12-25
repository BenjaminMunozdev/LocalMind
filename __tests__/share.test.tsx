/**
 * Texto compartido desde otra app: llega al cuadro de texto, sin enviarse.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {DeviceEventEmitter, NativeModules, TextInput} from 'react-native';
import App from '../App';
import {clipShared, CLIPPED_MARK, MAX_SHARE_CHARS} from '../src/lib/share';
import {loadShareToNew, resetAll, saveShareToNew} from '../src/lib/storage';

const native = NativeModules.LocalMindShare;

beforeEach(() => resetAll());
afterEach(() => native.getInitialShare.mockImplementation(async () => null));

/** El cuadro de la conversación: el TextInput que envía. */
function composerText(tree: ReactTestRenderer.ReactTestRenderer): string {
  const input = tree.root.findAllByType(TextInput).find(n => n.props.returnKeyType === 'send');
  return input?.props.value ?? '';
}

describe('compartir', () => {
  it('recorta un texto muy largo y lo marca', () => {
    expect(clipShared('hola')).toBe('hola');
    const long = clipShared('x'.repeat(MAX_SHARE_CHARS + 10));
    expect(long).toHaveLength(MAX_SHARE_CHARS + CLIPPED_MARK.length);
    expect(long.endsWith(CLIPPED_MARK)).toBe(true);
  });

  it('el texto del arranque y el que llega después quedan escritos, uno debajo del otro', async () => {
    native.getInitialShare.mockImplementation(async () => 'https://ejemplo.cl/nota');
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(<App />);
    });
    expect(composerText(tree)).toBe('https://ejemplo.cl/nota');

    await act(async () => {
      DeviceEventEmitter.emit('LocalMindShare', 'otro texto');
    });
    expect(composerText(tree)).toBe('https://ejemplo.cl/nota\n\notro texto');
    await act(async () => tree.unmount());
  });

  it('el ajuste de conversación nueva viene apagado y se guarda', () => {
    expect(loadShareToNew()).toBe(false);
    saveShareToNew(true);
    expect(loadShareToNew()).toBe(true);
  });
});
