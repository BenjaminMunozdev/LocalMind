/** Cambiar de idioma con la app entera montada: es la raíz la que redibuja. */
import React from 'react';
import {Text} from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';
import {setLanguage} from '../src/lib/i18n';

it('al elegir inglés cambian ajustes y la conversación, que sigue montada', async () => {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  const press = (props: object) =>
    ReactTestRenderer.act(async () => {
      tree.root.findAll(n => typeof n.props.onPress === 'function' && Object.entries(props).every(([k, v]) => n.props[k] === v))[0].props.onPress();
    });
  const text = () => tree.root.findAllByType(Text).map(n => String(n.props.children)).join('\n');

  expect(text()).toContain('¿En qué te ayudo?');
  await press({accessibilityLabel: 'Ajustes'});
  expect(text()).toContain('ventana de contexto');
  await press({testID: 'language-toggle'});
  await press({testID: 'language-en'});

  expect(text()).toContain('context window');
  expect(text()).toContain('How can I help you?');
  expect(text()).not.toContain('ventana de contexto');
  // El composer lleva memo: se entera por su cuenta.
  expect(tree.root.findAllByProps({accessibilityLabel: 'Change model'}).length).toBeGreaterThan(0);
  expect(tree.root.findAllByProps({accessibilityLabel: 'Cambiar de modelo'})).toHaveLength(0);

  await ReactTestRenderer.act(async () => {
    setLanguage('es');
    tree.unmount();
  });
});
