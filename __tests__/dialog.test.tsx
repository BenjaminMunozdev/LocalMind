/** @format */
import React from 'react';
import {Modal} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';
import Dialog from '../src/components/Dialog';
import {Alert, currentDialog} from '../src/lib/dialog';

async function mount() {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(<Dialog />);
  });
  const ids = () =>
    tree.root
      .findAll(n => typeof n.props.testID === 'string' && typeof n.props.onPress === 'function')
      .map(n => n.props.testID)
      .filter((id, i, all) => id !== 'dialog-scrim' && all.indexOf(id) === i);
  const press = (id: string) =>
    act(async () => tree.root.findAll(n => n.props.testID === id && n.props.onPress)[0].props.onPress());
  return {tree, ids, press};
}

it('sin botones pone uno para cerrar', async () => {
  const {tree, ids, press} = await mount();
  expect(tree.toJSON()).toBeNull();
  await act(async () => Alert.alert('hola', 'texto'));
  expect(ids()).toEqual(['dialog-cancel']);
  await press('dialog-cancel');
  expect(tree.toJSON()).toBeNull();
});

it('cada botón hace lo suyo una vez, y el siguiente aviso espera', async () => {
  const {press} = await mount();
  const yes = jest.fn(() => Alert.alert('tercero'));
  await act(async () => {
    Alert.alert('primero', undefined, [{text: 'no', style: 'cancel'}, {text: 'sí', onPress: yes}]);
    Alert.alert('segundo');
  });
  expect(currentDialog()?.title).toBe('primero');
  await press('dialog-action-0');
  expect(yes).toHaveBeenCalledTimes(1);
  expect(currentDialog()?.title).toBe('segundo');
  await press('dialog-cancel');
  expect(currentDialog()?.title).toBe('tercero');
  await press('dialog-cancel');
});

it('atrás cancela; si hay que elegir, no cierra', async () => {
  const {tree, press} = await mount();
  const back = () => act(async () => tree.root.findByType(Modal).props.onRequestClose());
  const no = jest.fn();
  await act(async () => Alert.alert('a', undefined, [{text: 'no', style: 'cancel', onPress: no}, {text: 'sí'}]));
  await back();
  expect(no).toHaveBeenCalledTimes(1);
  expect(currentDialog()).toBeNull();
  await act(async () => Alert.alert('b', undefined, [{text: 'uno'}, {text: 'dos'}]));
  await back();
  expect(currentDialog()?.title).toBe('b');
  await press('dialog-action-1');
  expect(currentDialog()).toBeNull();
});

it('lo que borra va al final, y un menú cancelable trae su cancelar', async () => {
  const {ids, press} = await mount();
  const erase = jest.fn();
  await act(async () =>
    Alert.alert('chat', undefined, [{text: 'borrar', style: 'destructive', onPress: erase}, {text: 'exportar'}], {
      cancelable: true,
    }),
  );
  expect(ids()).toEqual(['dialog-action-0', 'dialog-action-1', 'dialog-cancel']);
  await press('dialog-action-1');
  expect(erase).toHaveBeenCalledTimes(1);
});
