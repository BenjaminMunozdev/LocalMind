/**
 * Guardar una respuesta como .docx o .xlsx: el archivo lo arma la app desde
 * el markdown, así que un markdown torcido nunca deja un XML roto.
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {NativeModules} from 'react-native';
import {Alert} from '../src/lib/dialog';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {saveDocuments} from '@react-native-documents/picker';
import {tablesIn, toDocx} from '../src/lib/export/docx';
import {toXlsx} from '../src/lib/export/table';
import {crc32} from '../src/lib/export/zip';
import {saveAnswer} from '../src/lib/export/save';
import {toHtml} from '../src/lib/export/html';
import {fileRequest, titleSlug, withFileNote} from '../src/lib/export/request';
import Conversation from '../src/screens/Conversation';
import {useLlamaModel} from '../src/hooks/useLlamaModel';
import {resetAll} from '../src/lib/storage';
import {saveChatState} from '../src/lib/chats';

const fs = ReactNativeBlobUtil.fs as unknown as Record<string, jest.Mock>;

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

/** Cada etiqueta que abre, cierra en orden, y no queda un & ni un < suelto. */
function expectWellFormed(xml: string): void {
  const body = xml.replace(/^<\?xml[^>]*\?>\s*/, '');
  const stack: string[] = [];
  for (const [, close, name, self] of body.matchAll(/<(\/?)([\w:]+)[^<>]*?(\/?)>/g)) {
    if (close) {
      expect(stack.pop()).toBe(name);
    } else if (!self) {
      stack.push(name);
    }
  }
  expect(stack).toEqual([]);
  const text = body.replace(/<[^<>]*>/g, '');
  expect(text).not.toMatch(/<|>|&(?!amp;|lt;|gt;|quot;|apos;)/);
}

const ANSWER = [
  '> [Buscando información web...]',
  '# Informe de **ventas**',
  'Texto con *cursiva*, `código`, ~~tachado~~ y un [enlace](https://ejemplo.cl/a?b=1&c=2).',
  '',
  '- uno',
  '  - dos <con> & signos',
  '1. primero',
  '',
  '> una cita',
  '',
  '```ts',
  'const x = 1 < 2;',
  '```',
  '',
  '| Producto | Precio |',
  '|---|---:|',
  '| Pan | 1200 |',
  '',
  '| a |',
  '|---|',
  '| b |',
].join('\n');

describe('docx', () => {
  const files = unzip(toDocx(ANSWER));
  const doc = files['word/document.xml'];

  it('trae las partes de un documento de Word, con XML bien formado', () => {
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/styles.xml',
    ]);
    Object.values(files).forEach(expectWellFormed);
  });

  it('títulos, formato, listas, cita, código y tablas; sin los avisos de la app', () => {
    expect(doc).toContain('<w:pStyle w:val="Heading1"/>');
    expect(doc).toContain('<w:b/></w:rPr><w:t xml:space="preserve">ventas</w:t>');
    expect(doc).toContain('<w:i/></w:rPr><w:t xml:space="preserve">cursiva</w:t>');
    expect(doc).toContain('<w:strike/>');
    expect(doc).toContain('Consolas');
    expect(doc).toContain('• ');
    expect(doc).toContain('1. ');
    expect(doc).toContain('dos &lt;con&gt; &amp; signos');
    expect(doc).toContain('<w:pStyle w:val="Quote"/>');
    expect(doc).toContain('const x = 1 &lt; 2;');
    expect(doc.match(/<w:tbl>/g)).toHaveLength(2);
    expect(doc).toContain('<w:jc w:val="right"/>');
    expect(doc).not.toContain('Buscando');
  });

  it('el enlace va a las relaciones, escapado', () => {
    expect(doc).toContain('<w:hyperlink r:id="rId2">');
    expect(files['word/_rels/document.xml.rels']).toContain(
      'Target="https://ejemplo.cl/a?b=1&amp;c=2" TargetMode="External"',
    );
  });

  it('nunca termina en una tabla, y una respuesta vacía sigue siendo un documento', () => {
    expect(doc).toMatch(/<\/w:tbl><w:p\/><w:sectPr>/);
    expectWellFormed(unzip(toDocx(''))['word/document.xml']);
  });
});

describe('planilla de una respuesta', () => {
  it('junta todas las tablas, una hoja por tabla', () => {
    const tables = tablesIn(ANSWER);
    expect(tables).toEqual([
      {header: ['Producto', 'Precio'], rows: [['Pan', '1200']]},
      {header: ['a'], rows: [['b']]},
    ]);
    const files = unzip(toXlsx(tables));
    expect(files['xl/workbook.xml']).toContain('<sheet name="tabla 1" sheetId="1" r:id="rId1"/>');
    expect(files['xl/workbook.xml']).toContain('<sheet name="tabla 2" sheetId="2" r:id="rId2"/>');
    expect(files['xl/_rels/workbook.xml.rels']).toContain('Id="rId3"');
    expect(files['xl/worksheets/sheet2.xml']).toContain('>b<');
    Object.values(files).forEach(expectWellFormed);
  });
});

describe('guardar la respuesta', () => {
  beforeEach(() => jest.clearAllMocks());

  it('docx con el nombre de su título y su tipo; sin título, con la fecha', async () => {
    expect(await saveAnswer(ANSWER, 'docx')).toBe('saved');
    const [path] = fs.writeFile.mock.calls[0];
    expect(path).toMatch(/\/informe-de-ventas\.docx$/);
    await saveAnswer('sin título', 'docx');
    expect(fs.writeFile.mock.calls[1][0]).toMatch(/\/respuesta-.*\.docx$/);
    expect(saveDocuments).toHaveBeenCalledWith(
      expect.objectContaining({
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    );
  });
});

function Harness() {
  const llm = useLlamaModel();
  return <Conversation llm={llm} onOpenModels={() => {}} onOpenHistory={() => {}} onOpenSettings={() => {}} />;
}

describe('el botón de la respuesta', () => {
  it('ofrece planilla solo si la respuesta trae tablas, y avisa cuando guardó', async () => {
    resetAll();
    saveChatState(
      [
        {id: 't-1', kind: 'text', text: 'Solo texto'},
        {id: 't-2', kind: 'text', text: '| a |\n|---|\n| 1 |'},
      ],
      [{role: 'user', content: 'pregunta'}],
    );
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Harness />);
    });
    const buttons = tree.root.findAll(
      n => n.props.testID === 'save-answer' && typeof n.props.onPress === 'function',
    );
    expect(buttons).toHaveLength(2);
    const options = (i: number) => alert.mock.calls[i][2] as {text: string; onPress?: () => void}[];

    await ReactTestRenderer.act(async () => buttons[0].props.onPress());
    expect(options(0).map(b => b.text)).toEqual(['pdf', 'documento .docx']);

    await ReactTestRenderer.act(async () => buttons[1].props.onPress());
    expect(options(1).map(b => b.text)).toEqual(['planilla .xlsx', 'pdf', 'documento .docx']);
    await ReactTestRenderer.act(async () => options(1)[0].onPress!());
    expect(tree.root.findByProps({testID: 'save-answer-status'}).props.children).toBe('guardada');

    alert.mockRestore();
    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('pedir un archivo', () => {
  it('reconoce Word, Excel y PDF pedidos, no los que nombran un adjunto', () => {
    expect(fileRequest('hazme un Word con un informe')).toBe('docx');
    expect(fileRequest('pásalo a .docx')).toBe('docx');
    expect(fileRequest('un documento de word sobre el agua')).toBe('docx');
    expect(fileRequest('una planilla con los gastos')).toBe('xlsx');
    expect(fileRequest('arma una hoja de cálculo')).toBe('xlsx');
    expect(fileRequest('en excel o en word')).toBe('docx');
    expect(fileRequest('hazme un pdf con el informe')).toBe('pdf');
    expect(fileRequest('guárdalo como PDF')).toBe('pdf');
    expect(fileRequest('resume este pdf')).toBeNull();
    expect(fileRequest('qué dice esta planilla')).toBeNull();
    expect(fileRequest('resume este documento')).toBeNull();
    expect(fileRequest('una palabra: wordle')).toBeNull();
  });

  it('la instrucción va solo en el mensaje del turno, aunque traiga el documento delante', () => {
    const messages = [
      {role: 'system' as const, content: 'eres útil'},
      {role: 'user' as const, content: 'hazme un word'},
      {role: 'assistant' as const, content: 'listo'},
      {role: 'user' as const, content: '[archivo adjunto: a.docx]\n…\n\nhazme un word'},
      {role: 'user' as const, content: 'resultados de la búsqueda'},
    ];
    const out = withFileNote(messages, 'hazme un word', 'docx');
    expect(out[3].content).toMatch(/hazme un word\n\n\(La app convierte tu respuesta en un archivo Word/);
    expect(out[1].content).toBe('hazme un word');
    expect(out[4].content).toBe('resultados de la búsqueda');
    expect(messages[3].content).not.toContain('La app');
  });

  it('el nombre sale del primer título, sin tildes ni signos', () => {
    expect(titleSlug('# Informe de Ventas 2026: Región Ñuble\n\ntexto')).toBe('informe-de-ventas-2026-region-nuble');
    expect(titleSlug('texto\n## **Plan** anual')).toBe('plan-anual');
    expect(titleSlug('sin título')).toBeNull();
    expect(titleSlug('# ¡¡¡')).toBeNull();
  });
});

describe('la tarjeta de guardar', () => {
  it('sale bajo la respuesta pedida como archivo; un excel sin tablas no la lleva', async () => {
    resetAll();
    saveChatState(
      [
        {id: 'u-1', kind: 'user', text: 'hazme un word con un informe'},
        {id: 't-1', kind: 'text', text: '# Informe\n\ntexto'},
        {id: 'u-2', kind: 'user', text: 'una planilla de gastos'},
        {id: 't-2', kind: 'text', text: 'no tengo datos'},
        {id: 'u-3', kind: 'user', text: 'hazme una planilla nueva'},
        {id: 't-3', kind: 'text', text: '| a |\n|---|\n| 1 |'},
        {id: 'u-4', kind: 'user', text: 'gracias'},
        {id: 't-4', kind: 'text', text: 'de nada'},
        {id: 'u-5', kind: 'user', text: 'ahora en pdf'},
        {id: 't-5', kind: 'text', text: '# Reporte final\n\nlisto'},
      ],
      [{role: 'user', content: 'pregunta'}],
    );
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Harness />);
    });
    const cards = tree.root.findAll(
      n => n.props.testID === 'export-card' && typeof n.props.onPress === 'function',
    );
    expect(cards.map(c => c.props.accessibilityLabel)).toEqual([
      'guardar como documento word',
      'guardar como planilla excel',
      'guardar como pdf',
    ]);
    jest.clearAllMocks();
    await ReactTestRenderer.act(async () => cards[0].props.onPress());
    expect(fs.writeFile.mock.calls[0][0]).toMatch(/\/informe\.docx$/);
    expect(tree.root.findByProps({testID: 'export-status'}).props.children).toBe('guardado');

    // El pdf abre la impresión de Android con el nombre del título.
    await ReactTestRenderer.act(async () => cards[2].props.onPress());
    expect(NativeModules.LocalMindPrint.printHtml).toHaveBeenCalledWith(
      expect.stringContaining('<h1>Reporte final</h1>'),
      'reporte-final',
    );
    await ReactTestRenderer.act(() => tree.unmount());
  });
});

describe('pdf', () => {
  it('la página trae el formato, escapado, y sin los avisos de la app', () => {
    const html = toHtml(ANSWER, 'informe <1>');
    expect(html).toContain('<title>informe &lt;1&gt;</title>');
    expect(html).toContain('<h1>Informe de <b>ventas</b></h1>');
    expect(html).toContain('<i>cursiva</i>');
    expect(html).toContain('<a href="https://ejemplo.cl/a?b=1&amp;c=2">enlace</a>');
    expect(html).toContain('dos &lt;con&gt; &amp; signos');
    expect(html).toContain('<pre>const x = 1 &lt; 2;');
    expect(html).toContain('<table><thead><tr><th');
    expect(html).not.toContain('Buscando información');
  });
});
