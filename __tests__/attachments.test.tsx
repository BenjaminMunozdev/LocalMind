/**
 * Adjuntar un .docx o .xlsx: el texto lo saca el módulo nativo, queda en
 * disco y la conversación lleva solo la referencia. El texto viaja delante
 * del mensaje en cada petición.
 *
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {NativeModules} from 'react-native';
import {pick} from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {fileTexts, kindOf, MAX_FILE_BYTES, pickDocument, sizeLabel} from '../src/lib/attachments';
import {buildRequest, withFiles} from '../src/lib/prompt';
import type {ChatEngine, ChatMessage, FileRef} from '../src/lib/chat/types';
import {createTurnCoordinator, type TurnDeps} from '../src/lib/turn';
import Composer from '../src/components/Composer';
import {ThemeProvider} from '../src/components/ThemeProvider';

const fs = ReactNativeBlobUtil.fs as unknown as Record<string, jest.Mock>;
const pickMock = pick as jest.Mock;
const extract = NativeModules.LocalMindDocuments.extractText as jest.Mock;

const DOC: FileRef = {
  name: 'informe.docx',
  path: '/mock/documents/attachments/1.txt',
  size: 84_000,
  kind: 'docx',
  chars: 30,
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('elegir un documento', () => {
  it('saca el texto, lo guarda y devuelve la referencia', async () => {
    pickMock.mockResolvedValueOnce([{uri: 'content://x', name: 'Informe.DOCX', size: 2048}]);
    const file = await pickDocument();
    expect(extract).toHaveBeenCalledWith('content://x', 'docx', 200_000);
    expect(file).toEqual(
      expect.objectContaining({name: 'Informe.DOCX', kind: 'docx', size: 2048, chars: 32}),
    );
    expect(fs.writeFile).toHaveBeenCalledWith(file!.path, '# Informe\n\nVentas de enero: 120.', 'utf8');
    // Ya en la caché: no hace falta leerlo de disco.
    expect((await fileTexts([file!.path])).get(file!.path)).toContain('Ventas');
  });

  it('cancelar no es un error; un archivo grande, vacío o de otro tipo sí', async () => {
    pickMock.mockRejectedValueOnce({code: 'OPERATION_CANCELED'});
    expect(await pickDocument()).toBeNull();

    pickMock.mockResolvedValueOnce([{uri: 'content://x', name: 'g.xlsx', size: MAX_FILE_BYTES + 1}]);
    await expect(pickDocument()).rejects.toThrow('el tope es 10,0 MB');

    pickMock.mockResolvedValueOnce([{uri: 'content://x', name: 'v.docx', size: 10}]);
    extract.mockResolvedValueOnce({text: '  ', truncated: false});
    await expect(pickDocument()).rejects.toThrow('no trae texto');

    pickMock.mockResolvedValueOnce([{uri: 'content://x', name: 'a.pdf', size: 10}]);
    await expect(pickDocument()).rejects.toThrow('solo se leen .docx y .xlsx');
  });

  it('nombres y tamaños', () => {
    expect(kindOf('a.XLSX')).toBe('xlsx');
    expect(kindOf('a.doc')).toBeNull();
    expect(sizeLabel(84_000)).toBe('82 KB');
    expect(sizeLabel(2_500_000)).toBe('2,4 MB');
  });
});

describe('la petición', () => {
  it('pone el texto del documento delante del mensaje, solo al viajar', () => {
    const history: ChatMessage[] = [
      {role: 'system', content: 'eres útil'},
      {role: 'user', content: 'resume', files: [DOC], turn: 'u1'},
    ];
    const req = buildRequest(history, {
      temperature: 0.7,
      enableThinking: false,
      fileText: () => 'Ventas de enero: 120.',
    });
    expect(req.messages[1]).toEqual({
      role: 'user',
      content: '[archivo adjunto: informe.docx]\nVentas de enero: 120.\n[fin de informe.docx]\n\nresume',
    });
    // El historial guardado no cambia.
    expect(history[1].content).toBe('resume');
  });

  it('si el texto ya no está, se lo dice al modelo', () => {
    expect(withFiles([DOC], 'resume', () => undefined)).toContain('no se pudo leer');
  });
});

describe('el turno', () => {
  it('guarda la referencia, lee el texto y no busca enlaces dentro del documento', async () => {
    let sent: ChatMessage[] = [];
    const engine = {
      kind: 'local' as const,
      acceptsImages: false,
      async complete(req: {messages: ChatMessage[]}, onDelta: (d: {content?: string}) => void) {
        sent = req.messages;
        onDelta({content: 'listo'});
        return {
          content: 'listo',
          reasoning: '',
          toolCalls: [],
          interrupted: false,
          stopReason: 'eos' as const,
          contextTokens: 1,
          timing: {tokensPerSecond: 1, msPerToken: 1, promptMs: 1, tokensPredicted: 1},
        };
      },
      stop: async () => {},
      whenIdle: async () => {},
      release: async () => {},
    } as unknown as ChatEngine;
    let history: ChatMessage[] = [{role: 'system', content: 's'}];
    const readLink = jest.fn();
    const deps = {
      engine: () => engine,
      history: {get: () => history, set: (m: ChatMessage[]) => (history = m)},
      lowMemory: () => false,
      requestOptions: () => ({temperature: 0.7, enableThinking: false}),
      search: jest.fn(async () => ''),
      readLink,
      fileTexts: jest.fn(async () => new Map([[DOC.path, 'ver https://ejemplo.cl']])),
      modelName: () => 'falso',
      onDropped: jest.fn(),
      onStats: jest.fn(),
      onStart: jest.fn(),
      onEnd: jest.fn(),
    } satisfies TurnDeps;
    await createTurnCoordinator(deps).run({
      text: 'resume https://otro.cl',
      files: [DOC],
      onToken: () => {},
    });
    expect(history[1]).toEqual({role: 'user', content: 'resume https://otro.cl', files: [DOC]});
    expect(sent[1].content).toContain('ver https://ejemplo.cl');
    expect(readLink).not.toHaveBeenCalled();

    // La pregunta siguiente, sin adjunto: el documento sigue y no se busca antes.
    await createTurnCoordinator(deps).run({text: '¿cuánto cuesta el dólar hoy?', onToken: () => {}});
    expect(deps.search).not.toHaveBeenCalled();
    expect(sent.at(-1)?.content).toBe('¿cuánto cuesta el dólar hoy?');
    expect(sent[1].content).toContain('ver https://ejemplo.cl');
  });
});

describe('el cuadro de texto', () => {
  it('muestra la tarjeta, deja enviar sin texto y se puede quitar', async () => {
    const onSend = jest.fn(() => true);
    const onClearDocument = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(
        <ThemeProvider>
          <Composer
            placeholder=""
            editable
            ready
            streaming={false}
            onSend={onSend}
            onStop={() => {}}
            contextLabel={null}
            bottomPad={0}
            canAttach
            document="▤ informe.docx · 82 KB"
            onClearDocument={onClearDocument}
          />
        </ThemeProvider>,
      );
    });
    expect(tree.root.findAllByProps({testID: 'attach'})).toHaveLength(0);
    const clear = tree.root.find(n => n.props.testID === 'clear-document' && n.props.onPress);
    await ReactTestRenderer.act(async () => clear.props.onPress());
    expect(onClearDocument).toHaveBeenCalled();
    await ReactTestRenderer.act(() => tree.unmount());
  });
});
