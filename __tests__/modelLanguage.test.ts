/** Lo que recibe el modelo: español si la app está en español, inglés si no. */
import {Chess} from 'chess.js';
import {chessMessages} from '../src/lib/chess';
import {fileRequest, withFileNote} from '../src/lib/export/request';
import {LANGUAGES, setLanguage} from '../src/lib/i18n';
import {buildRequest, DEFAULT_SYSTEM_PROMPT, memoryForTurn, seedHistory} from '../src/lib/prompt';
import {CommandInterceptor} from '../src/lib/search/CommandInterceptor';
import {docNoSearchMessage} from '../src/lib/search/notices';
import {formatForModel, searchFailure} from '../src/lib/search/service';

afterEach(() => setLanguage('es'));

const day = new Date(2026, 11, 30);
const files = [{path: 'a', name: 'a.docx', chars: 3, truncated: true}];

function everything(): string {
  const memory = memoryForTurn(
    {enabled: true, remote: false, autoSave: true, items: [{id: '1', text: 'x', at: 0}]} as never,
    false,
  );
  const game = new Chess();
  // Un caballo atacado por un peón: salen los avisos y las notas de las jugadas.
  ['e4', 'Nf6', 'e5'].forEach(m => game.move(m));
  const user = {role: 'user' as const, content: 'x', files};
  const request = buildRequest(
    seedHistory(DEFAULT_SYSTEM_PROMPT, [user as never]),
    {temperature: 0, enableThinking: false, memory: memory!.prompt, fileText: () => 'abc'},
    day,
  );
  return JSON.stringify([
    request.messages,
    buildRequest([user as never], {temperature: 0, enableThinking: false}).messages,
    (['docx', 'pdf', 'xlsx'] as const).map(f => withFileNote([{role: 'user', content: 'x'}], 'x', f)),
    chessMessages(game, ['Zz9']),
    docNoSearchMessage(),
    formatForModel({kind: 'empty', query: 'x'}),
    formatForModel({kind: 'failed', query: 'x', reason: 'x'}),
    formatForModel(
      {kind: 'results', query: 'x', via: 'you', items: [{title: 'x', snippet: 'x', url: 'u'}], page: {url: 'u', text: 'x'}} as never,
      'web-1',
    ),
  ]);
}

const SPANISH = /[áéíóúñ¿«]|\b(el|la|los|que|con|una|del|usuario)\b/i;

it.each(['en', 'ja', 'hi', 'ur'] as const)('en %s no queda español en lo que recibe', id => {
  setLanguage(id);
  const sent = everything();
  expect(sent.match(SPANISH)?.[0]).toBeUndefined();
  expect(sent).toContain('Wednesday, December 30, 2026');
  expect(sent).toContain('[SEARCH:short query]');
  expect(sent).toContain(`Reply in ${LANGUAGES[id].english}`);
  expect(searchFailure(formatForModel({kind: 'failed', query: 'x', reason: 'red caída'}))).toBe('red caída');
});

it('en español sigue recibiendo el suyo', () => {
  const sent = everything();
  expect(sent).toContain('Hoy es miércoles 30 de diciembre de 2026');
  expect(sent).toContain('[BUSCAR:consulta corta]');
  expect(sent).not.toMatch(/\b(the|your|answer|reply)\b/i);
});

it('un prompt propio no se traduce', () => {
  setLanguage('ja');
  const {messages} = buildRequest(seedHistory('Habla como pirata.', []), {temperature: 0, enableThinking: false});
  expect(messages[0].content).toBe('Habla como pirata.');
});

it('entiende las órdenes en los dos idiomas', () => {
  const seen: string[] = [];
  const run = (text: string) => {
    const interceptor = new CommandInterceptor(t => seen.push(t), q => seen.push(`busca ${q}`), {
      onRemember: f => `guarda ${f}`,
    });
    interceptor.feed(text);
    interceptor.flush();
  };
  ['[SEARCH:a]', '[BUSCAR:b]', '[REMEMBER: c]', '[RECORDAR:d]', '[SEA]'].forEach(run);
  expect(seen.join('|')).toBe('busca a|busca b|guarda c|guarda d|[SEA]');
});

it('en inglés detecta el archivo que se pide, y «a word» no es Word', () => {
  setLanguage('en');
  expect(fileRequest('make me a Word document about cats')).toBe('docx');
  expect(fileRequest('put it in excel')).toBe('xlsx');
  expect(fileRequest('export this as a pdf')).toBe('pdf');
  expect(fileRequest('what is a word for happy?')).toBeNull();
  expect(fileRequest('summarize this pdf')).toBeNull();
});
