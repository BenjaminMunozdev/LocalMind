import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import Composer from '../src/components/Composer';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {
  deleteImages,
  IMAGES_DIR,
  imageFileName,
  imageUri,
  sweepImages,
} from '../src/lib/images';

const fs = ReactNativeBlobUtil.fs as unknown as {
  ls: jest.Mock;
  unlink: jest.Mock;
};

describe('borrar imágenes', () => {
  beforeEach(() => {
    fs.ls.mockReset();
    fs.unlink.mockReset().mockResolvedValue(undefined);
  });

  it('borra solo copias propias, nunca un archivo fuera de su carpeta', async () => {
    await deleteImages([`${IMAGES_DIR}/1.jpg`, '/sdcard/DCIM/foto.jpg', `${IMAGES_DIR}/../x`]);
    expect(fs.unlink.mock.calls).toEqual([[`${IMAGES_DIR}/1.jpg`]]);
  });

  it('al arrancar borra las que ya no usa ninguna conversación', async () => {
    fs.ls.mockResolvedValue(['1.jpg', '2.png']);
    const n = await sweepImages(new Set([`${IMAGES_DIR}/1.jpg`]));
    expect(n).toBe(1);
    expect(fs.unlink.mock.calls).toEqual([[`${IMAGES_DIR}/2.png`]]);
  });

  it('sin carpeta de imágenes no hace nada y no lanza', async () => {
    fs.ls.mockRejectedValue(new Error('no existe'));
    await expect(sweepImages(new Set())).resolves.toBe(0);
  });
});

describe('imageFileName', () => {
  it('conserva la extensión y pone una por defecto', () => {
    expect(imageFileName('Foto.PNG', 5)).toBe('5.png');
    expect(imageFileName('scan.jpeg', 6)).toBe('6.jpeg');
    expect(imageFileName(null, 7)).toBe('7.jpg');
    expect(imageFileName('sin-extension', 8)).toBe('8.jpg');
  });

  it('imageUri agrega file:// una sola vez', () => {
    expect(imageUri('/data/a.jpg')).toBe('file:///data/a.jpg');
    expect(imageUri('file:///data/a.jpg')).toBe('file:///data/a.jpg');
  });
});

describe('Composer con imágenes', () => {
  function render(props: Partial<React.ComponentProps<typeof Composer>>) {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    ReactTestRenderer.act(() => {
      tree = ReactTestRenderer.create(
        <Composer
          placeholder="escribe"
          editable
          ready
          streaming={false}
          onSend={() => true}
          onStop={() => {}}
          contextLabel={null}
          bottomPad={0}
          {...props}
        />,
      );
    });
    return tree;
  }

  it('«+ imagen» solo aparece si el modelo lee imágenes', () => {
    expect(render({canAttach: false}).root.findAllByProps({testID: 'attach'})).toHaveLength(0);
    const onAttach = jest.fn();
    const tree = render({canAttach: true, onAttach});
    ReactTestRenderer.act(() => tree.root.findByProps({testID: 'attach'}).props.onPress());
    expect(onAttach).toHaveBeenCalled();
  });

  it('con una imagen adjunta se puede enviar sin texto', () => {
    const onSend = jest.fn(() => true);
    const tree = render({canAttach: true, attachment: '/data/a.jpg', onSend});
    const send = tree.root.findByProps({testID: 'send'});
    expect(send.props.disabled).toBe(false);
    ReactTestRenderer.act(() => send.props.onPress());
    expect(onSend).toHaveBeenCalledWith('');
    expect(tree.root.findAllByProps({testID: 'attach'})).toHaveLength(0);
  });
});
