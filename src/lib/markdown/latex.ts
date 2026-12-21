/**
 * LaTeX básico a texto.
 *
 * Los modelos escriben fórmulas en LaTeX ($\text{CO}_2$, $\frac{1}{2}$) y la
 * app no tiene un motor de fórmulas: sería una dependencia grande, con
 * WebView. Lo común cabe en Unicode: subíndices y superíndices, letras
 * griegas, operadores, fracciones en línea y raíces. Si queda un comando que
 * no se entiende, se devuelve null y la fórmula se muestra tal cual, en mono.
 */

const SYMBOLS: Record<string, string> = {
  // Griegas
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ',
  varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'φ',
  varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  // Operadores y relaciones
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', ast: '∗', star: '⋆',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈',
  sim: '∼', simeq: '≃', cong: '≅', equiv: '≡', propto: '∝', ll: '≪', gg: '≫',
  infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', int: '∫',
  oint: '∮', iint: '∬', lim: 'lim', log: 'log', ln: 'ln', exp: 'exp',
  sin: 'sin', cos: 'cos', tan: 'tan', max: 'max', min: 'min', det: 'det',
  // Flechas
  to: '→', rightarrow: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔',
  Rightarrow: '⇒', implies: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔',
  iff: '⇔', mapsto: '↦', uparrow: '↑', downarrow: '↓',
  longrightarrow: '⟶', rightleftharpoons: '⇌',
  // Conjuntos y lógica
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃',
  supseteq: '⊇', cup: '∪', cap: '∩', emptyset: '∅', varnothing: '∅',
  forall: '∀', exists: '∃', neg: '¬', lnot: '¬', land: '∧', wedge: '∧',
  lor: '∨', vee: '∨', setminus: '∖',
  // Varios
  circ: '∘', degree: '°', prime: '′', angle: '∠', perp: '⊥', parallel: '∥',
  ldots: '…', dots: '…', cdots: '⋯', vdots: '⋮', hbar: 'ℏ', ell: 'ℓ',
  langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉',
  mid: '|', vert: '|', Vert: '‖', backslash: '\\',
  // Espacios
  quad: ' ', qquad: '  ',
};

/** Comandos de un solo signo: \, \; \{ \% … */
const PUNCT: Record<string, string> = {
  ',': ' ', ';': ' ', ':': ' ', '!': '', ' ': ' ', '\\': ' ',
  '{': '{', '}': '}', '%': '%', '$': '$', '#': '#', '&': '&', _: '_', '|': '‖',
};

/** Comandos cuyo argumento es texto: se queda el texto. */
const TEXTUAL = new Set([
  'text', 'textrm', 'textbf', 'textit', 'mathrm', 'mathbf', 'mathit',
  'mathsf', 'mathtt', 'mathcal', 'operatorname', 'mbox', 'boldsymbol', 'bm',
  'textnormal', 'emph', 'overline', 'underline', 'hat', 'bar', 'vec', 'tilde',
  'dot', 'widehat', 'overrightarrow',
]);

/** Delimitadores de tamaño: se borran y queda el signo que acompañan. */
const SIZING = new Set([
  'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl',
  'Bigr', 'middle', 'displaystyle', 'textstyle', 'limits', 'nolimits',
]);

const BLACKBOARD: Record<string, string> = {
  R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', H: 'ℍ',
};

const SUP: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶',
  '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼',
  '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', '∘': '°', '°': '°', '′': '′',
  '*': '*', '∗': '*', T: 'ᵀ', x: 'ˣ', y: 'ʸ', a: 'ᵃ', b: 'ᵇ', c: 'ᶜ',
  d: 'ᵈ', e: 'ᵉ', k: 'ᵏ', m: 'ᵐ', t: 'ᵗ',
};

const SUB: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆',
  '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', '−': '₋', '=': '₌',
  '(': '₍', ')': '₎', a: 'ₐ', e: 'ₑ', o: 'ₒ', x: 'ₓ', h: 'ₕ', k: 'ₖ',
  l: 'ₗ', m: 'ₘ', n: 'ₙ', p: 'ₚ', s: 'ₛ', t: 'ₜ', i: 'ᵢ', r: 'ᵣ', u: 'ᵤ',
  v: 'ᵥ', j: 'ⱼ',
};

/** Pasa cada signo a su versión alta o baja; null si alguno no la tiene. */
function shift(text: string, table: Record<string, string>): string | null {
  let out = '';
  for (const ch of text.replace(/\s+/g, '')) {
    const mapped = table[ch];
    if (mapped === undefined) {
      return null;
    }
    out += mapped;
  }
  return out;
}

/** Un operando de varios signos va entre paréntesis: (a+b)/2. */
function wrap(text: string): string {
  const t = text.trim();
  return /^[\p{L}\p{N}.,′°]+$/u.test(t) || /^\(.*\)$/.test(t) ? t : `(${t})`;
}

/** Convierte una fórmula; null si trae algo que no se sabe escribir. */
export function texToText(tex: string): string | null {
  let i = 0;
  let failed = false;

  const skipSpaces = () => {
    while (i < tex.length && /\s/.test(tex[i])) {
      i++;
    }
  };

  /** Un argumento: {grupo}, un comando o un signo. */
  const arg = (keepSpaces = false): string => {
    skipSpaces();
    if (tex[i] === '{') {
      i++;
      return group(keepSpaces);
    }
    if (tex[i] === '\\') {
      return command();
    }
    return i < tex.length ? tex[i++] : '';
  };

  /** Lo que hay hasta la llave que cierra (ya consumida la que abre). */
  const group = (keepSpaces: boolean): string => {
    const out = sequence(true, keepSpaces);
    if (tex[i] === '}') {
      i++;
    }
    return out;
  };

  /** El texto crudo de un {grupo}: para \text, que no es fórmula. */
  const rawGroup = (): string => {
    skipSpaces();
    if (tex[i] !== '{') {
      return arg(true);
    }
    let depth = 0;
    const start = i + 1;
    for (; i < tex.length; i++) {
      if (tex[i] === '{') {
        depth++;
      } else if (tex[i] === '}' && --depth === 0) {
        break;
      }
    }
    const inner = tex.slice(start, i);
    i++;
    // Un \text puede traer escapes o fórmulas dentro: se convierten igual.
    return inner.includes('\\') || inner.includes('$')
      ? texToText(inner.replace(/\$/g, '')) ?? fail(inner)
      : inner;
  };

  const fail = (text: string) => {
    failed = true;
    return text;
  };

  const command = (): string => {
    i++; // la barra
    const letters = /^[A-Za-z]+/.exec(tex.slice(i));
    if (!letters) {
      const ch = tex[i++] ?? '';
      return PUNCT[ch] ?? fail(ch);
    }
    const name = letters[0];
    i += name.length;
    if (SYMBOLS[name] !== undefined) {
      return SYMBOLS[name];
    }
    if (TEXTUAL.has(name)) {
      return name.startsWith('text') || name === 'mbox' || name === 'operatorname'
        ? rawGroup()
        : arg();
    }
    if (SIZING.has(name)) {
      return '';
    }
    switch (name) {
      case 'frac':
      case 'dfrac':
      case 'tfrac': {
        const top = arg();
        const bottom = arg();
        return `${wrap(top)}/${wrap(bottom)}`;
      }
      case 'sqrt': {
        let index = '';
        skipSpaces();
        if (tex[i] === '[') {
          const end = tex.indexOf(']', i);
          index = end > i ? tex.slice(i + 1, end) : '';
          i = end > i ? end + 1 : i + 1;
        }
        const radicand = wrap(arg());
        return `${index ? shift(index, SUP) ?? `${index}` : ''}√${radicand}`;
      }
      case 'mathbb': {
        const letter = arg();
        return BLACKBOARD[letter] ?? letter;
      }
      case 'not': {
        const next = arg();
        return next === '=' ? '≠' : next === '∈' ? '∉' : `${next}̸`;
      }
      default:
        return fail(`\\${name}`);
    }
  };

  /** Una secuencia de signos, hasta el final o la llave que cierra. */
  const sequence = (inGroup: boolean, keepSpaces = false): string => {
    let out = '';
    while (i < tex.length && !(inGroup && tex[i] === '}')) {
      const ch = tex[i];
      if (ch === '\\') {
        out += command();
      } else if (ch === '{') {
        i++;
        out += group(keepSpaces);
      } else if (ch === '^' || ch === '_') {
        i++;
        const value = arg();
        const table = ch === '^' ? SUP : SUB;
        const shifted = shift(value, table);
        out +=
          shifted ??
          `${ch}${value.length > 1 ? `(${value})` : value}`;
      } else if (/\s/.test(ch)) {
        i++;
        if (keepSpaces || !out.endsWith(' ')) {
          out += ' ';
        }
      } else if (ch === '&' || ch === '~') {
        i++;
        out += ' ';
      } else if (ch === '-') {
        i++;
        out += '−';
      } else {
        i++;
        out += ch;
      }
    }
    return out;
  };

  const out = sequence(false).replace(/ {2,}/g, ' ').trim();
  return failed || !out ? null : out;
}
