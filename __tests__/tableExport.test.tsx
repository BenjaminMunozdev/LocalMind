/**
 * Exportar las tablas de una respuesta: copiarlas con tabuladores y
 * descargarlas en xlsx o csv donde el usuario elija.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {Alert} from '../src/lib/dialog';
import ReactNativeBlobUtil from 'react-native-blob-util';
import Clipboard from '@react-native-clipboard/clipboard';
import {saveDocuments} from '@react-native-documents/picker';
import {columnName, plainTable, toCsv, toTsv, toXlsx} from '../src/lib/export/table';
import {crc32, toBase64, zipStore} from '../src/lib/export/zip';
import {exportFileName, saveTable} from '../src/lib/export/save';
import {splitBlocks} from '../src/lib/markdown/blocks';
import {ThemeProvider} from '../src/components/ThemeProvider';
import Markdown from '../src/components/Markdown';

const fs = ReactNativeBlobUtil.fs as unknown as Record<string, jest.Mock>;
const TABLE = {
  header: ['Modelo', 'Tamaño', 'tok/s', 'Nota'],
  rows: [
    ['Gemma', '2.4', '27', 'rápido & "bueno" <sí>'],
    ['Qwen', '007', '-3.5', ''],
    ['Ñandú', '1.234', '12', 'línea, dos'],
  ],
};

/** Lee un zip sin comprimir: nombre → texto. */
function unzip(bytes: Uint8Array): Record<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const out: Record<string, string> = {};
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    const size = view.getUint32(at + 18, true);
    const nameLen = view.getUint16(at + 26, true);
    const name = decoder.decode(bytes.subarray(at + 30, at + 30 + nameLen));
    const start = at + 30 + nameLen;
    out[name] = decoder.decode(bytes.subarray(start, start + size));
    expect(view.getUint32(at + 14, true)).toBe(crc32(bytes.subarray(start, start + size)));
    at = start + size;
  }
  return out;
}

beforeEach(() => jest.clearAllMocks());

describe('zip y base64', () => {
  it('el CRC-32 es el estándar', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('base64 igual al de Node, con y sin relleno', () => {
    for (const text of ['', 'a', 'ab', 'abc', 'tamaño ñ']) {
      const bytes = new TextEncoder().encode(text);
      expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    }
  });

  it('el zip guarda cada archivo con su nombre y su CRC', () => {
    const zip = zipStore([
      {name: 'a.txt', data: new TextEncoder().encode('hola')},
      {name: 'dir/ñ.xml', data: new TextEncoder().encode('<x/>')},
    ]);
    expect(unzip(zip)).toEqual({'a.txt': 'hola', 'dir/ñ.xml': '<x/>'});
  });
});

describe('xlsx', () => {
  const files = unzip(toXlsx(TABLE));
  const sheet = files['xl/worksheets/sheet1.xml'];

  it('trae las partes de un libro de Excel', () => {
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
  });

  it('la cabecera va en negrita y fija; el texto, escapado y con acentos', () => {
    expect(sheet).toContain('<c r="B1" s="1" t="inlineStr"><is><t xml:space="preserve">Tamaño</t>');
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain('rápido &amp; &quot;bueno&quot; &lt;sí&gt;');
    expect(sheet).toContain('Ñandú');
  });

  it('solo los números claros pasan a celda numérica', () => {
    expect(sheet).toContain('<c r="B2"><v>2.4</v></c>');
    expect(sheet).toContain('<c r="C3"><v>-3.5</v></c>');
    // «007» y «1.234» (mil doscientos…) se quedan como texto.
    expect(sheet).toContain('<c r="B3" t="inlineStr"><is><t xml:space="preserve">007</t>');
    expect(sheet).toContain('<c r="B4" t="inlineStr"><is><t xml:space="preserve">1.234</t>');
    // Una celda vacía fuera de la cabecera no se escribe.
    expect(sheet).not.toContain('r="D3"');
  });

  it('nombra columnas más allá de la Z', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });
});

describe('csv y texto', () => {
  it('csv con BOM, comillas donde hacen falta y CRLF', () => {
    expect(toCsv(TABLE)).toBe(
      '\uFEFFModelo,Tamaño,tok/s,Nota\r\n' +
        'Gemma,2.4,27,"rápido & ""bueno"" <sí>"\r\n' +
        'Qwen,007,-3.5,\r\n' +
        'Ñandú,1.234,12,"línea, dos"\r\n',
    );
  });

  it('copiar: tabuladores, sin saltos dentro de las celdas', () => {
    expect(toTsv({header: ['a', 'b'], rows: [['1\t2', 'x\ny']]})).toBe('a\tb\n1 2\tx y');
  });

  it('las celdas salen sin marcas de markdown', () => {
    const [table] = splitBlocks('| **a** | `b` |\n|---|---|\n| [web](https://x.org) | $x^2$ |');
    if (table.kind !== 'table') {
      throw new Error('no es tabla');
    }
    expect(plainTable(table.header, table.rows)).toEqual({header: ['a', 'b'], rows: [['web', 'x²']]});
  });
});

describe('guardar', () => {
  it('propone un nombre con la fecha y la hora', () => {
    expect(exportFileName('xlsx', new Date(2026, 11, 20, 9, 5))).toBe('tabla-2026-12-20-0905.xlsx');
  });

  it('escribe en la caché, abre «guardar como» y borra la copia', async () => {
    expect(await saveTable(TABLE, 'xlsx')).toBe('saved');
    const [path, data, encoding] = fs.writeFile.mock.calls[0];
    expect(path).toMatch(/^\/mock\/cache\/exports\/tabla-.*\.xlsx$/);
    expect(encoding).toBe('base64');
    expect(Buffer.from(data, 'base64').subarray(0, 2).toString()).toBe('PK');
    expect(saveDocuments).toHaveBeenCalledWith({
      sourceUris: [`file://${path}`],
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: path.split('/').pop(),
    });
    expect(fs.unlink).toHaveBeenCalledWith(path);
  });

  it('cerrar el diálogo es cancelar; otro error es fallar; y siempre se borra la copia', async () => {
    (saveDocuments as jest.Mock).mockRejectedValueOnce({code: 'OPERATION_CANCELED'});
    expect(await saveTable(TABLE, 'csv')).toBe('cancelled');
    expect(fs.writeFile.mock.calls[0][2]).toBe('utf8');
    (saveDocuments as jest.Mock).mockRejectedValueOnce(new Error('sin permiso'));
    expect(await saveTable(TABLE, 'csv')).toBe('failed');
    expect(fs.unlink).toHaveBeenCalledTimes(2);
  });
});

describe('en la respuesta', () => {
  async function render() {
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <ThemeProvider>
          <Markdown blocks={splitBlocks('| a | b |\n|---|---|\n| 1 | **2** |')} />
        </ThemeProvider>,
      );
    });
    return tree;
  }
  const press = (tree: ReactTestRenderer.ReactTestRenderer, id: string) =>
    ReactTestRenderer.act(async () =>
      tree.root.find(n => n.props.testID === id && n.props.onPress).props.onPress(),
    );

  it('copiar la tabla la deja lista para pegar en una hoja', async () => {
    const tree = await render();
    await press(tree, 'copy-table');
    expect(Clipboard.setString).toHaveBeenCalledWith('a\tb\n1\t2');
    await ReactTestRenderer.act(() => tree.unmount());
  });

  it('descargar pregunta el formato y avisa cuando se guardó', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const tree = await render();
    await press(tree, 'download-table');
    const buttons = alert.mock.calls[0][2] as {text: string; onPress?: () => void}[];
    expect(buttons.map(b => b.text)).toEqual(['cancelar', 'csv', 'xlsx']);
    await ReactTestRenderer.act(async () => buttons[2].onPress!());
    expect(saveDocuments).toHaveBeenCalled();
    expect(tree.root.findByProps({testID: 'table-status'}).props.children).toBe('guardada');
    alert.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });
});
