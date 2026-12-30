/**
 * CommandInterceptor
 *
 * Máquina de estados entre los tokens de llama.rn y el callback de UI.
 * Detecta comandos [BUSCAR:consulta] en el stream, los intercepta y dispara
 * onSearchCommand en vez de reenviarlos.
 *
 * Estados:
 *   normal    → paso directo; vigila `[`
 *   matching  → visto `[`; acumula para verificar contra el prefijo `[BUSCAR:`
 *   capturing → prefijo casado; acumula la consulta hasta `]`
 *
 * Mantiene dos acumuladores distintos:
 *   - `emitted`: lo que se mandó al callback de UI.
 *   - `history`: solo la prosa del modelo. Ni el comando ni el texto que la
 *     UI añada por su cuenta entran aquí, así que `[BUSCAR:…]` nunca puede
 *     acabar en el contexto del LLM.
 *
 * En inglés son [SEARCH:…] y [REMEMBER:…] (ver `forModel`). Se entienden los
 * cuatro siempre: el prompt propio de un usuario puede pedirlos en cualquiera.
 *
 * Con `onRemember`, también intercepta [RECORDAR:dato]: el dato va a la
 * memoria y en su lugar la UI recibe el aviso que devuelva (no el historial).
 *
 * Con `interceptCommands: false` el patrón se trata como texto normal. La
 * completion de seguimiento del flujo RAG no lo usa: intercepta y descarta,
 * para que un segundo comando ni dispare otra búsqueda ni se vea.
 */

const SEARCH_PREFIXES = ['[BUSCAR:', '[SEARCH:'];
const REMEMBER_PREFIXES = ['[RECORDAR:', '[REMEMBER:'];

type State = 'normal' | 'matching' | 'capturing';

export interface CommandInterceptorOptions {
  /** Si es false, [BUSCAR:…] pasa como texto literal. Por defecto true. */
  interceptCommands?: boolean;
  /** Guarda un [RECORDAR:…]; devuelve el aviso para la UI, o '' si nada. */
  onRemember?: (fact: string) => string;
}

export class CommandInterceptor {
  private state: State = 'normal';
  private commandBuffer = '';
  /** El comando que se está capturando. */
  private prefix = '';
  private normalBuffer = '';
  private emitted = '';
  private history = '';

  private readonly onToken: (text: string) => void;
  private readonly onSearchCommand: (query: string) => void;
  private readonly interceptCommands: boolean;
  private readonly onRemember?: (fact: string) => string;
  private readonly prefixes: string[];

  constructor(
    onToken: (text: string) => void,
    onSearchCommand: (query: string) => void,
    options: CommandInterceptorOptions = {},
  ) {
    this.onToken = onToken;
    this.onSearchCommand = onSearchCommand;
    this.interceptCommands = options.interceptCommands ?? true;
    this.onRemember = options.onRemember;
    this.prefixes = this.onRemember ? [...SEARCH_PREFIXES, ...REMEMBER_PREFIXES] : SEARCH_PREFIXES;
  }

  /** Alimenta un fragmento de token crudo de llama.rn. */
  feed(token: string): void {
    for (const char of token) {
      this.processChar(char);
    }
    // Vuelca el texto normal acumulado tras procesar el token completo.
    this.flushNormal();
  }

  /**
   * Al final de la generación, para emitir cualquier buffer colgando
   * (por ejemplo un `[BUSCAR:` que nunca cerró).
   */
  flush(): void {
    if (this.state === 'matching') {
      this.normalBuffer += this.commandBuffer;
    } else if (this.state === 'capturing') {
      // Comando incompleto: se emite como texto literal.
      this.normalBuffer += this.prefix + this.commandBuffer;
    }
    this.commandBuffer = '';
    this.state = 'normal';
    this.flushNormal();
  }

  /** Todo el texto que se reenvió al callback de UI. */
  getEmittedText(): string {
    return this.emitted;
  }

  /**
   * Solo la prosa del modelo, sin comandos. Esto es lo que entra en
   * messagesRef como turno del asistente.
   */
  getHistoryText(): string {
    return this.history;
  }

  /* ── internos ── */

  private flushNormal(): void {
    if (this.normalBuffer) {
      this.emitted += this.normalBuffer;
      this.history += this.normalBuffer;
      this.onToken(this.normalBuffer);
      this.normalBuffer = '';
    }
  }

  private processChar(char: string): void {
    if (!this.interceptCommands) {
      this.normalBuffer += char;
      return;
    }

    switch (this.state) {
      case 'normal':
        if (char === '[') {
          // Posible inicio de comando: primero vuelca lo normal pendiente,
          // luego empieza a acumular en commandBuffer.
          this.flushNormal();
          this.commandBuffer = '[';
          this.state = 'matching';
        } else {
          this.normalBuffer += char;
        }
        break;

      case 'matching':
        this.commandBuffer += char;

        if (this.prefixes.some(p => p.startsWith(this.commandBuffer))) {
          // Sigue siendo un prefijo válido.
          if (this.prefixes.includes(this.commandBuffer)) {
            // Prefijo completo → a capturar la consulta.
            this.prefix = this.commandBuffer;
            this.state = 'capturing';
            this.commandBuffer = '';
          }
        } else {
          // El patrón se rompió. El `[` inicial no era un comando.
          // Se emite literal y se reevalúa el resto: alguno podría ser un `[` nuevo.
          const broken = this.commandBuffer;
          this.commandBuffer = '';
          this.state = 'normal';
          this.normalBuffer += broken[0];
          for (let i = 1; i < broken.length; i++) {
            this.processChar(broken[i]);
          }
        }
        break;

      case 'capturing':
        if (char === ']') {
          const query = this.commandBuffer;
          this.commandBuffer = '';
          this.state = 'normal';

          // El comando no va ni a la UI ni al historial: se descarta entero.
          // El feedback visual lo decide quien llama, no el interceptor.
          if (REMEMBER_PREFIXES.includes(this.prefix) && this.onRemember) {
            const notice = this.onRemember(query.trim());
            if (notice) {
              this.emitted += notice;
              this.onToken(notice);
            }
          } else {
            this.onSearchCommand(query);
          }
        } else {
          this.commandBuffer += char;
        }
        break;
    }
  }
}
