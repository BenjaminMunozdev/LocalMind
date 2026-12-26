import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import {NativeModules, Text} from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {deleteSecret, saveSecret} from '../src/lib/secrets';
import {
  checkAccess,
  checkDownloads,
  HF_TOKEN_SECRET,
  fileUrl,
  modelFiles,
  recommendedFile,
  searchModels,
  startDownload,
} from '../src/lib/models';
import {loadDownloads, saveDownloads} from '../src/lib/storage';
import Download from '../src/screens/Download';

const GB = 1024 ** 3;
const native = NativeModules.LocalMindDownloads;
const fs = ReactNativeBlobUtil.fs as unknown as Record<string, jest.Mock>;

function mockFetch(byUrl: (url: string) => unknown) {
  (globalThis as any).fetch = jest.fn(async (url: string) => ({
    ok: true,
    status: 200,
    json: async () => byUrl(url),
  }));
}

beforeEach(() => {
  saveDownloads([]);
  jest.clearAllMocks();
});

describe('archivos de un repo', () => {
  const tree = [
    {type: 'file', path: 'README.md', size: 10},
    {type: 'file', path: 'Qwen3.5-4B-Q8_0.gguf', size: 4.5 * GB},
    {type: 'file', path: 'Qwen3.5-4B-Q4_K_M.gguf', size: 2.7 * GB},
    {type: 'file', path: 'Qwen3.5-4B-Q4_0.gguf', size: 2.6 * GB},
    {type: 'file', path: 'mmproj-F16.gguf', size: 0.6 * GB},
    {type: 'file', path: 'Qwen3.5-4B-Q4_0_4_4.gguf', size: 2.6 * GB},
    {type: 'file', path: 'BF16/q-00001-of-00002.gguf', size: 4 * GB},
    {type: 'file', path: 'gemma-4-E2B-it-web.litertlm', size: 2 * GB},
    {type: 'file', path: 'gemma-4-E2B-it_Qualcomm_QCS8275.litertlm', size: 2.7 * GB},
    {type: 'directory', path: 'sub.gguf'},
  ];

  it('deja solo los modelos que la app carga, del más liviano al más pesado', () => {
    expect(modelFiles(tree).map(f => f.path)).toEqual([
      'Qwen3.5-4B-Q4_0.gguf',
      'Qwen3.5-4B-Q4_K_M.gguf',
      'Qwen3.5-4B-Q8_0.gguf',
    ]);
  });

  it('recomienda Q4_0, si no Q4_K_M, y solo entre los que caben', () => {
    const files = modelFiles(tree);
    expect(recommendedFile(files, 4.3 * GB)).toBe('Qwen3.5-4B-Q4_0.gguf');
    expect(recommendedFile(files.filter(f => !/q4_0/i.test(f.path)), 4.3 * GB)).toBe(
      'Qwen3.5-4B-Q4_K_M.gguf',
    );
    expect(recommendedFile(files, 2 * GB)).toBeNull();
    expect(
      recommendedFile([{path: 'gemma-4-E2B-it.litertlm', size: 2.5 * GB}], 4.3 * GB),
    ).toBe('gemma-4-E2B-it.litertlm');
  });

  it('arma la dirección de descarga con las carpetas', () => {
    expect(fileUrl('unsloth/Q-GGUF', 'BF16/a b.gguf')).toBe(
      'https://huggingface.co/unsloth/Q-GGUF/resolve/main/BF16/a%20b.gguf?download=true',
    );
  });
});

describe('búsqueda', () => {
  it('junta .gguf y .litertlm sin repetir, los más descargados primero', async () => {
    mockFetch(url =>
      url.includes('filter=gguf')
        ? [{id: 'a/uno-GGUF', downloads: 10, gated: false}, {id: 'c/mixto', downloads: 5}]
        : [{id: 'litert-community/gemma', downloads: 50, gated: 'auto'}, {id: 'c/mixto', downloads: 5}],
    );
    const found = await searchModels(' gemma ');
    expect(found).toEqual([
      {id: 'litert-community/gemma', downloads: 50, gated: 'auto'},
      {id: 'a/uno-GGUF', downloads: 10, gated: false},
      {id: 'c/mixto', downloads: 5, gated: false},
    ]);
    expect((globalThis as any).fetch.mock.calls[0][0]).toContain('&search=gemma');
  });

  it('sin red, lo dice', async () => {
    (globalThis as any).fetch = jest.fn(async () => {
      throw new Error('offline');
    });
    await expect(searchModels('x')).rejects.toThrow('no se pudo conectar con hugging face');
  });
});

describe('descargas', () => {
  const file = {path: 'Qwen3.5-4B-Q4_0.gguf', size: 2583221408};

  it('la guarda en curso y muestra el avance', async () => {
    const entry = await startDownload('unsloth/Qwen3.5-4B-GGUF', file);
    expect(native.enqueue).toHaveBeenCalledWith(
      expect.stringContaining('/resolve/main/Qwen3.5-4B-Q4_0.gguf'),
      entry.fileName,
      'Qwen3.5-4B-Q4_0.gguf',
      null,
    );
    expect(entry.fileName).toMatch(/^Qwen3\.5-4B-Q4_0\.[a-z0-9]+\.gguf$/);
    native.query.mockResolvedValueOnce({status: 'running', bytes: 1000, total: file.size});
    const [state] = await checkDownloads();
    expect(state).toMatchObject({status: 'running', bytes: 1000});
    expect(loadDownloads()).toHaveLength(1);
  });

  it('al terminar la mueve a la carpeta de modelos y sale de la lista', async () => {
    const entry = await startDownload('r/m', file);
    native.query.mockResolvedValueOnce({status: 'done', bytes: file.size, total: file.size});
    const [state] = await checkDownloads();
    expect(state.status).toBe('installed');
    expect(fs.mv).toHaveBeenCalledWith(
      `/mock/external/Download/${entry.fileName}`,
      `/mock/documents/models/${entry.fileName}`,
    );
    expect(loadDownloads()).toEqual([]);
  });

  it('si no se puede renombrar, copia y borra lo bajado', async () => {
    await startDownload('r/m', file);
    native.query.mockResolvedValueOnce({status: 'done'});
    fs.mv.mockRejectedValueOnce(new Error('mv failed'));
    const [state] = await checkDownloads();
    expect(state.status).toBe('installed');
    expect(fs.cp).toHaveBeenCalled();
    expect(fs.unlink).toHaveBeenCalled();
  });

  it('un modelo con licencia falla con el motivo y sale de la lista', async () => {
    await startDownload('google/gemma', file);
    native.query.mockResolvedValueOnce({status: 'failed', reason: 401});
    const [state] = await checkDownloads();
    expect(state).toMatchObject({
      status: 'failed',
      note: 'el modelo pide aceptar la licencia en hugging face',
    });
    expect(loadDownloads()).toEqual([]);
  });
});

describe('modelos con licencia', () => {
  const file = {path: 'gemma-3-1b-it-q4_0.gguf', size: 957 * 1024 ** 2};
  afterEach(() => deleteSecret(HF_TOKEN_SECRET));

  it('sin token no pregunta a hugging face', async () => {
    expect(await checkAccess('google/gemma', file)).toBe('no-token');
    expect(native.probe).not.toHaveBeenCalled();
  });

  it('con token, distingue token malo y licencia sin aceptar', async () => {
    await saveSecret(HF_TOKEN_SECRET, 'hf_prueba');
    native.probe.mockResolvedValueOnce(302).mockResolvedValueOnce(401).mockResolvedValueOnce(403);
    expect(await checkAccess('google/gemma', file)).toBe('ok');
    expect(native.probe).toHaveBeenCalledWith(expect.stringContaining('/google/gemma/resolve/'), 'hf_prueba');
    expect(await checkAccess('google/gemma', file)).toBe('bad-token');
    expect(await checkAccess('google/gemma', file)).toBe('not-accepted');
  });

  it('el token solo viaja con los modelos con licencia', async () => {
    await saveSecret(HF_TOKEN_SECRET, 'hf_prueba');
    await startDownload('libre/modelo', file);
    expect(native.enqueue.mock.calls[0][3]).toBeNull();
    await startDownload('google/gemma', file, true);
    expect(native.enqueue.mock.calls[1][3]).toBe('hf_prueba');
  });
});

describe('pantalla', () => {
  it('lista los modelos y, al tocar uno, sus archivos con el recomendado', async () => {
    mockFetch(url =>
      url.includes('/tree/')
        ? [
            {type: 'file', path: 'Q-Q4_0.gguf', size: 2.6 * GB},
            {type: 'file', path: 'Q-Q8_0.gguf', size: 40 * GB},
          ]
        : url.includes('filter=gguf')
        ? [{id: 'unsloth/Q-GGUF', downloads: 2400000, gated: false}]
        : [],
    );
    let tree!: ReactTestRenderer.ReactTestRenderer;
    await ReactTestRenderer.act(async () => {
      tree = ReactTestRenderer.create(<Download onClose={() => {}} />);
    });
    const text = () =>
      tree.root
        .findAllByType(Text)
        .map(n => [n.props.children].flat().join(''))
        .join('\n');
    expect(text()).toContain('2,4 M descargas');
    await ReactTestRenderer.act(async () => {
      tree.root.findByProps({testID: 'hf-unsloth/Q-GGUF'}).props.onPress();
    });
    expect(text()).toContain('Q-Q4_0.gguf');
    expect(text()).toContain('no cabe');
  });
});
