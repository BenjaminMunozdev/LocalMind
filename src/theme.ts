/**
 * Tema — transcripción literal de la hoja "tokens" (artboard 1e) del handoff
 * "Terminal Chat Local".
 *
 * Los nombres son los de la hoja, sin renombrar ni añadir intermedios. Si algo
 * no aparece aquí, no está en la hoja: no se inventa, se pregunta.
 *
 * Superficie oscura única, acento con avaricia.
 */

import {type TextStyle} from 'react-native';

/* ─── Familia tipográfica ─── */

/**
 * JetBrains Mono, empaquetada en assets/fonts.
 *
 * Cada peso es una familia propia porque Android no compone pesos de fuentes
 * personalizadas: pedir fontWeight sobre una familia que ya es SemiBold
 * produce un bold sintetizado. Por eso la escala fija `fontFamily` y NUNCA
 * `fontWeight`; el peso de la hoja va codificado en el nombre.
 *
 * Las cadenas son los PostScript names de los .ttf, que aquí coinciden con el
 * nombre de archivo, así que valen igual en iOS y en Android.
 */
export const fontFamily = {
  /** 400 */
  regular: 'JetBrainsMono-Regular',
  /** 500 */
  medium: 'JetBrainsMono-Medium',
  /** 600 */
  semibold: 'JetBrainsMono-SemiBold',
  /** 700 */
  bold: 'JetBrainsMono-Bold',
  /** 400 cursiva — comentarios dentro del bloque de código. */
  italic: 'JetBrainsMono-Italic',
} as const;

/* ─── Paleta ─── */

export const color = {
  bg: {
    /** Lienzo único, sin capas. */
    base: '#0A0A0A',
    /** Bloque de código, franja llena. */
    inset: '#121212',
    /** Fila pulsada. En la hoja es «pulsada / hover»; en móvil, pressed. */
    press: '#101010',
  },
  rule: {
    /** 1px entre elementos hermanos. */
    hair: '#1F1F1F',
    /** 1px entre zonas · sangría de cita. */
    strong: '#2A2A2A',
  },
  fg: {
    /** Títulos, valores, énfasis. */
    hi: '#EDEDE8',
    /** Cuerpo de mensaje y código. */
    base: '#C9C9C2',
    /** Acciones secundarias · 6.7:1. */
    dim: '#9A9A93',
    /** Metadatos y etiquetas · 4.7:1, mínimo AA. */
    mute: '#7E7E77',
    /** Numeración y estado inactivo · 3.0:1. Nunca texto. */
    ghost: '#5E5E58',
  },
  code: {
    /** Literales · único matiz del código. */
    string: '#A8A399',
  },
  /** Solo estado vivo: cursor, en memoria, activo, valor editable. */
  accent: '#F2A93B',
} as const;

/* ─── Escala tipográfica ─── */

/**
 * La hoja da el tracking en em. React Native solo acepta `letterSpacing` en
 * puntos absolutos, así que se convierte con em × fontSize y se deja el valor
 * exacto, sin redondear:
 *
 *   nano    +.14em × 10 =  1.4
 *   meta    +.04em × 11 =  0.44
 *   lead    -.01em × 17 = -0.17
 *   display -.01em × 22 = -0.22
 */
export const type = {
  /** 10/14 · 600 · +.14em — etiquetas de sección. */
  nano: {
    fontFamily: fontFamily.semibold,
    fontSize: 10,
    lineHeight: 14,
    letterSpacing: 1.4,
  },
  /** 11/17 · 400 · +.04em — metadatos. */
  meta: {
    fontFamily: fontFamily.regular,
    fontSize: 11,
    lineHeight: 17,
    letterSpacing: 0.44,
  },
  /** 13/21 · 400 — etiqueta de control y prosa densa. */
  ui: {
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 21,
  },
  /** 13/21 · 400 — código. Mismas métricas que ui, distinto propósito. */
  code: {
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 21,
  },
  /** 15/24 · 400 — cuerpo del mensaje. Mínimo legible a una mano. */
  body: {
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 24,
  },
  /** 17/24 · 600 · -.01em — título de pantalla. */
  lead: {
    fontFamily: fontFamily.semibold,
    fontSize: 17,
    lineHeight: 24,
    letterSpacing: -0.17,
  },
  /** 22/28 · 600 · -.01em — estado vacío. */
  display: {
    fontFamily: fontFamily.semibold,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.22,
  },
} as const satisfies Record<string, TextStyle>;

/* ─── Reglas de la hoja, como medidas ─── */

/**
 * Las seis reglas del handoff. Las que son numéricas viven aquí para que
 * ningún componente necesite un literal de medida.
 */
export const space = {
  /** Sangría base. */
  gutter: 16,
  /** Sangría de cita, después del trazo de 1px. */
  quote: 14,
  /** Unidad de ritmo vertical: todo espaciado es múltiplo de esta. */
  rhythm: 4,
  /** Separación entre bloques. La hoja los fija a 20 y 24. */
  block: 20,
  blockLoose: 24,
  /** Zona táctil mínima, aunque el trazo visible sea de 1px. */
  touch: 44,
} as const;

/** Grosor único de trazo. No hay otros. */
export const hairline = 1;

/* ─── Medidas de los artboards ─── */

/**
 * Valores que los artboards fijan de forma explícita.
 *
 * El ritmo de 4 gobierna la separación vertical entre elementos; estas son
 * sangrías internas, huecos horizontales y anchos, donde el diseño manda con
 * su propio número. Están aquí, y no en los componentes, para que ninguna
 * pantalla necesite un literal y para que cada valor siga siendo rastreable
 * hasta el artboard del que sale.
 */
export const metric = {
  header: {
    /** Hueco sobre el título, bajo la barra del sistema. */
    top: 6,
    /** Subtítulo de metadatos bajo el título. */
    metaTop: 7,
    /** Cierre de la cabecera antes del trazo. */
    bottom: 12,
    /** Cabecera del selector: cierra más abajo que la de conversación. */
    bottomLoose: 14,
  },
  turn: {
    /** Hueco superior del primer turno. */
    top: 20,
    /** Hueco superior de los turnos siguientes. */
    topLoose: 24,
    /** Etiqueta de sección → contenido. */
    labelGap: 9,
  },
  code: {
    /** Hueco sobre la franja. */
    top: 14,
    padTop: 11,
    padBottom: 13,
    /** Cabecera de lenguaje → primera línea. */
    headGap: 10,
    /** Numeración → código. */
    numberGap: 14,
  },
  status: {
    /** Hueco sobre la fila de estado. */
    top: 14,
    /** Separación entre datos de la fila. */
    gap: 18,
  },
  footer: {
    /** Alto de la fila de modelo. */
    rowY: 9,
    /** Fila de entrada. */
    inputTop: 15,
    inputGap: 11,
    inputBottom: 26,
    /**
     * Tope al que deja de crecer la entrada de varias líneas: cinco líneas de
     * cuerpo. El artboard dibuja la entrada de una sola línea y no fija este
     * valor; sale de 5 × el interlineado de `type.body`.
     */
    inputMaxHeight: 120,
  },
  stream: {
    /**
     * Holgura para dar por bueno que la vista sigue pegada al fondo. El
     * artboard no dibuja el desplazamiento, así que este valor no sale de la
     * hoja: es la mitad de un turno, lo justo para que un rebote no suelte el
     * seguimiento.
     */
    bottomSlack: 12,
  },
  empty: {
    bottom: 30,
    leadTop: 12,
    /** Ancho máximo del párrafo de apoyo. */
    leadWidth: 300,
    labelTop: 34,
    listTop: 4,
    /** Fila de arranque sugerido. */
    rowY: 15,
    rowGap: 11,
  },
  settings: {
    /** Etiqueta de sección: la primera abre más arriba que las siguientes. */
    sectionTop: 22,
    sectionTopLoose: 26,
    sectionGap: 4,
    /** Bloque de temperatura. */
    tempTop: 14,
    tempBottom: 16,
    sliderTop: 12,
    sliderPadY: 4,
    sliderLineHeight: 18,
    /** +.02em sobre 15px, para que las casillas no se peguen. */
    sliderTracking: 0.3,
    /** 26 de alto + 9 arriba y abajo = los 44 de zona táctil de la hoja. */
    sliderHitSlop: 9,
    rangeTop: 8,
    /** Bloque de ventana de contexto. */
    ctxTop: 16,
    ctxBottom: 17,
    ctxNoteTop: 10,
    /** Ancho de los pasos − y +, y del valor entre ellos. */
    stepWidth: 22,
    stepGap: 16,
    valueWidth: 52,
    /** Bloque de system prompt. */
    promptTop: 12,
    promptBottom: 16,
    promptMetaTop: 10,
    /** Nota de cierre. */
    noteTop: 18,
    noteLineHeight: 18,
  },
  models: {
    /** Fila de modelo: sangría interna. */
    rowTop: 16,
    rowBottom: 15,
    /** Marca de activo → nombre. */
    markGap: 9,
    /** Ancho de la columna de marca. */
    markWidth: 8,
    /** Sangría de los metadatos, alineados bajo el nombre. */
    metaIndent: 17,
    metaTop: 7,
    /** Barra de memoria. */
    barTop: 9,
    barGap: 11,
    /** Alto del nombre del modelo en la fila. */
    nameLineHeight: 22,
    /** Pie del selector. */
    actionY: 15,
    noteTop: 13,
    noteBottom: 26,
  },
} as const;

/**
 * Reglas sin expresión numérica, aquí para que queden junto a las demás:
 *
 * - Un separador o el otro: nunca trazo de 1px y espacio grande a la vez.
 * - El acento no colorea texto largo ni superficies, solo estado.
 * - Sin radio, sin sombra, sin degradado, sin icono decorativo.
 *
 * De la tercera se sigue que este módulo no expone radios ni sombras: si un
 * componente los necesitara, es que se ha desviado del diseño.
 */
