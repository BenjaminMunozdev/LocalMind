/**
 * El tema elegido: se guarda, se lee al arrancar, se aplica sin reiniciar y
 * pinta la barra de navegación.
 *
 * @format
 */

import React from 'react';
import {NativeModules, Text} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';
import {
  ThemeProvider,
  useStyles,
  useTheme,
  useThemeChoice,
} from '../src/components/ThemeProvider';
import {loadThemeId, saveThemeId} from '../src/lib/storage';
import type {Theme, ThemeId} from '../src/theme';

const makeCalls = jest.fn();
const makeStyles = (t: Theme) => {
  makeCalls(t.name);
  return {label: {color: t.text.primary}};
};

let choose: (id: ThemeId) => void = () => {};

let tree: ReactTestRenderer.ReactTestRenderer;

function mount() {
  act(() => {
    tree = ReactTestRenderer.create(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
  });
}

/** El nombre del tema que pinta la sonda. */
function shown(): string {
  return tree.root.findByType(Text).props.children;
}

function Probe() {
  const theme = useTheme();
  const s = useStyles(makeStyles);
  const {setThemeId} = useThemeChoice();
  choose = setThemeId;
  return <Text style={s.label}>{theme.name}</Text>;
}

beforeEach(() => {
  saveThemeId('cafe');
  makeCalls.mockClear();
  (NativeModules.LocalMindSystemBars.setNavigationBar as jest.Mock).mockClear();
});

describe('ThemeProvider', () => {
  it('por defecto es café, con iconos claros en la barra', () => {
    mount();
    expect(shown()).toBe('café');
    expect(NativeModules.LocalMindSystemBars.setNavigationBar).toHaveBeenLastCalledWith(
      '#121212',
      false,
    );
  });

  it('cambiar de tema se aplica al instante y se guarda', () => {
    mount();
    act(() => choose('sakura'));
    expect(shown()).toBe('sakura');
    expect(loadThemeId()).toBe('sakura');
    // Tema claro: barra clara, con iconos oscuros.
    expect(NativeModules.LocalMindSystemBars.setNavigationBar).toHaveBeenLastCalledWith(
      '#FAF4ED',
      true,
    );
  });

  it('al arrancar lee el tema guardado', () => {
    saveThemeId('nami');
    mount();
    expect(shown()).toBe('nami');
  });

  it('los estilos se hacen una vez por tema, no en cada render', () => {
    mount();
    act(() => {
      tree.update(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
    });
    // La caché es del módulo: café ya se hizo en una prueba anterior.
    expect(makeCalls).not.toHaveBeenCalled();
    act(() => choose('sumi'));
    act(() => choose('cafe'));
    act(() => choose('sumi'));
    expect(makeCalls.mock.calls).toEqual([['sumi']]);
  });
});

describe('tema guardado', () => {
  it('un valor desconocido cae al café', () => {
    const {createMMKV} = require('react-native-mmkv');
    createMMKV({id: 'localmind'}).set('settings.theme', 'neon');
    expect(loadThemeId()).toBe('cafe');
  });
});
