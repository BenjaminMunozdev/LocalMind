/**
 * Tema — tokens del rediseño "app de chat moderna".
 *
 * Los nombres y valores son los de la especificación del rediseño, sin
 * renombrar ni añadir intermedios. Si algo no aparece aquí, no está en la
 * especificación: no se inventa, se pregunta.
 */

import {type TextStyle} from 'react-native';

/* ─── Familias tipográficas ─── */

/**
 * Inter para todo, JetBrains Mono solo para líneas técnicas (pasos del
 * agente, línea de métricas, bloques de código). Las dos van empaquetadas en
 * assets/fonts.
 *
 * Cada peso es una familia propia porque Android no compone pesos de fuentes
 * personalizadas: pedir fontWeight sobre una familia personalizada produce un
 * bold sintetizado. Por eso la escala fija `fontFamily` y NUNCA `fontWeight`;
 * el peso va codificado en el nombre.
 *
 * Las cadenas son los PostScript names de los .ttf, que coinciden con el
 * nombre de archivo, así que valen igual en iOS y en Android.
 */
export const fontFamily = {
  /** Inter 400 */
  regular: 'Inter-Regular',
  /** Inter 500 */
  medium: 'Inter-Medium',
  /** Inter 600 */
  semibold: 'Inter-SemiBold',
  /** JetBrains Mono 400 — solo líneas técnicas. */
  mono: 'JetBrainsMono-Regular',
} as const;

/* ─── Colores ─── */

export const color = {
  bg: {
    /** Fondo de todas las pantallas. */
    app: '#121212',
    /** Tarjetas dentro del chat, sugerencias. */
    card: '#181818',
    /** Cuadro de texto, buscador, fondos elevados. */
    input: '#212121',
    /** Burbuja de los mensajes del usuario. */
    userBubble: '#2A2A2A',
    /** Menú lateral. */
    drawer: '#171717',
    /** Conversación activa en el menú. */
    drawerSelected: '#262626',
    /** Hoja inferior (selector de modelo). */
    sheet: '#1C1C1C',
    /** Opción elegida en la hoja. */
    sheetSelected: '#262626',
  },
  /** Fondo detrás del menú y de la hoja. */
  scrim: 'rgba(0,0,0,0.6)',
  border: {
    /** Borde de tarjetas y sugerencias. */
    subtle: '#2E2E2E',
    /** Botones con contorno, asa de la hoja. */
    control: '#3A3A3A',
    /** Separadores dentro del menú. */
    divider: '#262626',
  },
  text: {
    /** Texto principal. */
    primary: '#ECECEC',
    /** Descripciones, flecha del selector. */
    secondary: '#A3A3A3',
    /** Etiquetas de sección, métricas, horas. */
    tertiary: '#8F8F8F',
    /** Pasos pendientes, controles inactivos. */
    disabled: '#6B6B6B',
  },
  /**
   * El acento café es solo un relleno. Nunca va como color de texto o de
   * icono sobre el fondo de la app: casi no se distingue. Sobre él, el texto
   * siempre va en `accent.on`.
   */
  accent: {
    /** Relleno: logo, botón Agente, contador. */
    fill: '#2E2620',
    /** Texto e iconos sobre accent.fill, punto de estado. */
    on: '#E8D9C8',
  },
  /** Marcas de completado. */
  success: '#6FCF97',
  button: {
    /** Botón principal (enviar, confirmar). */
    primaryBg: '#ECECEC',
    /** Texto e icono sobre el botón principal. */
    primaryText: '#121212',
  },
} as const;

/* ─── Temas ─── */

/**
 * `color` es el tema café, el de siempre, y lo fija theme.test.ts. Los temas
 * tienen la misma forma más unos tokens propios; las pantallas los leen con
 * useTheme() (src/components/ThemeProvider.tsx), no de `color`.
 */
export type ThemeId = 'cafe' | 'tsubaki' | 'sumi' | 'sakura' | 'nami' | 'matcha';

/** En el orden del selector de Ajustes. */
export const THEME_IDS: readonly ThemeId[] = [
  'cafe',
  'tsubaki',
  'sumi',
  'sakura',
  'nami',
  'matcha',
];

/** La forma de `color` con cadenas cualesquiera en vez de sus valores fijos. */
type Palette<T> = {
  readonly [K in keyof T]: T[K] extends string ? string : Palette<T[K]>;
};

export interface Theme extends Palette<typeof color> {
  /** Nombre en el selector, en minúsculas. */
  name: string;
  /** Texto sobre la burbuja del usuario. */
  bubbleText: string;
  /** El robot del menú, y lo encendido de interruptores y deslizador. */
  robot: string;
  /** Botón de enviar y su icono. */
  send: string;
  onSend: string;
  /** Enviar apagado. */
  sendOff: string;
  /** Texto de los bloques de código. */
  code: string;
  /** Franja bajo la cabecera de la conversación: tres tramos, o ninguna. */
  band: readonly [string, string, string] | null;
  radii: {
    userBubble: number;
    card: number;
    composer: number;
    chip: number;
    pill: number;
  };
  /** Borde del cuadro de texto, en text.primary: solo tsubaki lo lleva. */
  composerBorder: number;
  /** Iconos de la barra de estado y de la de navegación. */
  statusBar: 'light-content' | 'dark-content';
}

const cafe: Theme = {
  ...color,
  name: 'café',
  bubbleText: '#ECECEC',
  robot: '#E8D9C8',
  send: '#ECECEC',
  onSend: '#121212',
  sendOff: color.border.control,
  code: color.text.primary,
  band: null,
  radii: {userBubble: 20, card: 18, composer: 26, chip: 16, pill: 999},
  composerBorder: 0,
  statusBar: 'light-content',
};

export const themes: Readonly<Record<ThemeId, Theme>> = {
  cafe,
  tsubaki: {
    name: 'tsubaki',
    bg: {
      app: '#EDE5CE',
      card: '#E2D8BC',
      input: '#F5EFDD',
      userBubble: '#1D1D1F',
      drawer: '#E6DDC4',
      drawerSelected: '#D9CDAE',
      sheet: '#F2EBD7',
      sheetSelected: '#E2D8BC',
    },
    scrim: 'rgba(29,29,31,0.4)',
    border: {subtle: '#CFC3A3', control: '#1D1D1F', divider: '#D9CDAE'},
    text: {
      primary: '#1D1D1F',
      secondary: '#4A443A',
      tertiary: '#625B4C',
      disabled: '#9C927E',
    },
    accent: {fill: '#D9572B', on: '#F5EFDD'},
    success: '#3F7D4E',
    button: {primaryBg: '#1D1D1F', primaryText: '#EDE5CE'},
    bubbleText: '#EDE5CE',
    robot: '#1D1D1F',
    send: '#D9572B',
    onSend: '#F5EFDD',
    // Su border.control es negro, y apagado parecía encendido.
    sendOff: '#CFC3A3',
    code: '#6B2A16',
    band: ['#6B2A16', '#D9572B', '#F2A67E'],
    radii: {userBubble: 4, card: 4, composer: 6, chip: 2, pill: 999},
    composerBorder: 2,
    statusBar: 'dark-content',
  },
  sumi: {
    name: 'sumi',
    bg: {
      app: '#161513',
      card: '#211F1B',
      input: '#1D1B18',
      userBubble: '#2A2520',
      drawer: '#1A1917',
      drawerSelected: '#2A2520',
      sheet: '#1F1D1A',
      sheetSelected: '#2A2520',
    },
    scrim: 'rgba(0,0,0,0.6)',
    border: {subtle: '#2F2B25', control: '#3A352D', divider: '#2A2520'},
    text: {
      primary: '#EDE5CE',
      secondary: '#B5AC98',
      tertiary: '#8E8573',
      disabled: '#625B4C',
    },
    accent: {fill: '#E0643A', on: '#161513'},
    success: '#8DB580',
    button: {primaryBg: '#EDE5CE', primaryText: '#161513'},
    bubbleText: '#EDE5CE',
    robot: '#F2A67E',
    send: '#E0643A',
    onSend: '#161513',
    sendOff: '#3A352D',
    code: '#F2A67E',
    band: ['#6B2A16', '#E0643A', '#F2A67E'],
    radii: {userBubble: 6, card: 8, composer: 10, chip: 4, pill: 999},
    composerBorder: 0,
    statusBar: 'light-content',
  },
  sakura: {
    name: 'sakura',
    bg: {
      app: '#FAF4ED',
      card: '#F2E9E1',
      input: '#FFFAF3',
      userBubble: '#EBCFCB',
      drawer: '#F4EDE5',
      drawerSelected: '#EBE1D8',
      sheet: '#FFFAF3',
      sheetSelected: '#F2E9E1',
    },
    scrim: 'rgba(87,82,121,0.35)',
    border: {subtle: '#E5DDD5', control: '#CECACD', divider: '#EBE1D8'},
    text: {
      primary: '#575279',
      secondary: '#625E80',
      tertiary: '#6E6A86',
      disabled: '#9893A5',
    },
    accent: {fill: '#CB7672', on: '#FFFAF3'},
    success: '#56949F',
    button: {primaryBg: '#575279', primaryText: '#FAF4ED'},
    bubbleText: '#575279',
    robot: '#907AA9',
    send: '#CB7672',
    onSend: '#FFFAF3',
    sendOff: '#CECACD',
    code: '#907AA9',
    band: ['#EBCFCB', '#C4A7E7', '#9CCFD8'],
    radii: {userBubble: 20, card: 18, composer: 24, chip: 16, pill: 999},
    composerBorder: 0,
    statusBar: 'dark-content',
  },
  nami: {
    name: 'nami',
    bg: {
      app: '#1F1F28',
      card: '#2A2A37',
      input: '#252530',
      userBubble: '#2D4F67',
      drawer: '#1A1A22',
      drawerSelected: '#2D2D3A',
      sheet: '#252530',
      sheetSelected: '#2D2D3A',
    },
    scrim: 'rgba(0,0,0,0.6)',
    border: {subtle: '#363646', control: '#54546D', divider: '#2A2A37'},
    text: {
      primary: '#DCD7BA',
      secondary: '#C8C093',
      tertiary: '#938F84',
      disabled: '#625E5A',
    },
    accent: {fill: '#7E9CD8', on: '#1F1F28'},
    success: '#98BB6C',
    button: {primaryBg: '#DCD7BA', primaryText: '#1F1F28'},
    bubbleText: '#DCD7BA',
    robot: '#DCD7BA',
    send: '#7E9CD8',
    onSend: '#1F1F28',
    sendOff: '#54546D',
    code: '#C0A36E',
    band: ['#223249', '#7E9CD8', '#C0A36E'],
    radii: {userBubble: 12, card: 12, composer: 16, chip: 10, pill: 999},
    composerBorder: 0,
    statusBar: 'light-content',
  },
  matcha: {
    name: 'matcha',
    bg: {
      app: '#EFEDE4',
      card: '#E3E0D3',
      input: '#F6F4EC',
      userBubble: '#DCE0CC',
      drawer: '#E8E5DA',
      drawerSelected: '#DCD8CA',
      sheet: '#F6F4EC',
      sheetSelected: '#E3E0D3',
    },
    scrim: 'rgba(51,52,46,0.35)',
    border: {subtle: '#D6D2C4', control: '#B9B5A6', divider: '#DCD8CA'},
    text: {
      primary: '#33342E',
      secondary: '#55564D',
      tertiary: '#6B6B61',
      disabled: '#9A998D',
    },
    accent: {fill: '#6F7E4E', on: '#F6F4EC'},
    success: '#6F7E4E',
    button: {primaryBg: '#33342E', primaryText: '#EFEDE4'},
    bubbleText: '#33342E',
    robot: '#33342E',
    send: '#6F7E4E',
    onSend: '#F6F4EC',
    sendOff: '#B9B5A6',
    code: '#5E6B3F',
    band: ['#7C8B5A', '#7C8B5A', '#7C8B5A'],
    radii: {userBubble: 14, card: 14, composer: 18, chip: 12, pill: 999},
    composerBorder: 0,
    statusBar: 'dark-content',
  },
};

export const DEFAULT_THEME: ThemeId = 'cafe';

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

/**
 * El tablero del ajedrez escondido (/ajedrez). Va aparte de `color` porque no
 * es parte de la especificación del rediseño: tonos propios, apagados y
 * cálidos como el acento, a medio camino para que se vean las piezas de los
 * dos colores.
 */
export const chessBoard = {
  /**
   * El tablero lleva su propio fondo oscuro, sea cual sea el tema: las
   * blancas son gris claro y sobre un fondo claro no se veían.
   */
  background: '#121212',
  /** Solo las casillas claras son baldosas; las oscuras son el fondo. */
  tile: '#2C2C2C',
  /** La última jugada: la casilla toma un tinte cálido. */
  lastMove: '#3A3324',
  selected: '#404040',
  /** Destinos legales de la pieza elegida. */
  dot: 'rgba(220,220,220,0.3)',
  /** Blancas en gris claro; negras en negro con borde blanco. */
  whitePiece: '#D6D6D6',
  blackPiece: '#0D0D0D',
  blackOutline: '#E6E6E6',
  /** Grosor del borde de las negras. */
  outline: 1.25,
  /** Radio de la baldosa y alto de la pieza, respecto de la casilla. */
  tileRadiusScale: 0.14,
  pieceScale: 0.56,
  /** Font Awesome Free (OFL 1.1): las piezas sólidas. */
  font: 'FontAwesome-Solid',
} as const;

/* ─── Escala tipográfica ─── */

/**
 * La especificación da el interlineado como múltiplo del tamaño; React Native
 * lo pide en puntos, así que se deja el producto exacto, sin redondear:
 *
 *   greeting 24 × 1.3  = 31.2
 *   input    16 × 1.45 = 23.2
 *   body     16 × 1.55 = 24.8
 *
 * Donde la especificación no da interlineado, no se fija: manda el de la
 * fuente.
 */
export const type = {
  /** 24 / 600 / 1.3 — saludo del estado vacío. */
  greeting: {
    fontFamily: fontFamily.semibold,
    fontSize: 24,
    lineHeight: 31.2,
    // Las vocales altas del hindi y el bengalí se salen del interlineado y
    // Android las recorta: el relleno les da sitio y el margen lo compensa.
    paddingTop: 6,
    marginTop: -6,
  },
  /** 16 / 600 — nombre del modelo en la cabecera. */
  headerTitle: {fontFamily: fontFamily.semibold, fontSize: 16},
  /** 16 / 400 / 1.45 — cuadro de texto y burbuja del usuario. */
  input: {fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 23.2},
  /** 16 / 400 / 1.55 — respuestas del modelo. */
  body: {fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 24.8},
  /** 15 / 500 — ítems del menú y de la hoja, títulos de tarjeta. */
  item: {fontFamily: fontFamily.medium, fontSize: 15},
  /** 14 / 600 — botones. */
  button: {fontFamily: fontFamily.semibold, fontSize: 14},
  /** 13 / 400 — descripciones bajo un título. */
  secondary: {fontFamily: fontFamily.regular, fontSize: 13},
  /** 12 / 400 — etiquetas de sección y métricas. */
  label: {fontFamily: fontFamily.regular, fontSize: 12},
  /** 12 / 400, JetBrains Mono — líneas técnicas. */
  mono: {fontFamily: fontFamily.mono, fontSize: 12},
  /** 14 / 500 — título de una sugerencia del estado vacío (fase 2). */
  suggestion: {fontFamily: fontFamily.medium, fontSize: 14},
} as const satisfies Record<string, TextStyle>;

/**
 * Títulos del markdown de las respuestas. Van aparte de `type`, cuyas claves
 * fija theme.test.ts: son tamaños de la prosa, no de la interfaz.
 */
export const proseType = {
  /** # título */
  h1: {fontFamily: fontFamily.semibold, fontSize: 20, lineHeight: 28},
  /** ## título */
  h2: {fontFamily: fontFamily.semibold, fontSize: 18, lineHeight: 26},
  /** ### y menores: el tamaño del cuerpo, en semibold. */
  h3: {fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 24.8},
} as const satisfies Record<string, TextStyle>;

/**
 * Lo que atenúa el chat detrás del historial lateral: negro, como el scrim
 * de Material, para que oscurezca igual en los temas claros y en los
 * oscuros. Va aparte de `color`, cuyos grupos fija theme.test.ts.
 */
export const scrim = {color: '#000000', maxOpacity: 0.4} as const;

/**
 * El punto de «teléfono caliente» en el cuadro de texto, igual en todos los
 * temas. Aparte de `color`, cuyos grupos fija theme.test.ts.
 */
export const heatDot = '#DB8A35';

/* ─── Radios ─── */

export const radius = {
  composer: 26,
  card: 18,
  chip: 16,
  userBubble: 20,
  sheetTop: 24,
  logo: 14,
  search: 12,
  listItem: 10,
  /** Botones redondos y píldoras. */
  pill: 999,
} as const;

/* ─── Espaciado ─── */

/**
 * Base de 4. Nada lleva ancho fijo: todo es flex y se adapta (el diseño está
 * pensado a 390 de ancho).
 */
export const space = {
  /** Unidad base: todo espaciado es múltiplo de esta. */
  unit: 4,
  /** Margen lateral de pantalla. */
  screen: 16,
  /** Separación entre mensajes. */
  message: 20,
  /** Separación entre tarjeta y tarjeta. */
  card: 12,
  /** Zona táctil mínima en todo lo que se toca, aunque el icono sea más chico. */
  touch: 44,
} as const;

/** Grosor de borde. */
export const hairline = 1;

/* ─── Iconos ─── */

/**
 * Los iconos se dibujan con Views (src/components/Icon.tsx): el proyecto no
 * tiene librería de iconos y una lo sería nativa. Aquí van el trazo y los
 * tamaños; la geometría interna de cada icono es proporcional a su tamaño.
 */
export const icon = {
  /** Trazo de todos los iconos. */
  stroke: 2,
  /** Lupa del buscador y «+» de nueva conversación en el historial. */
  inline: 16,
  /** Iconos de cabecera (lápiz, más). La especificación no fija su tamaño. */
  header: 22,
  /** Ajustes de la cabecera: los controles pixel, en la grilla del robot. */
  settings: 24,
  /** Flecha del selector de modelo y del razonamiento. */
  chevron: 14,
  /** Copiar, bajo cada respuesta y en los bloques de código. */
  action: 16,
  /** Mira dentro del logo del estado vacío. No especificado. */
  logo: 20,
  /** Flecha dentro del botón de enviar. No especificado. */
  send: 16,
  /** Cuadrado del botón de detener. */
  stopSquare: 12,
  stopRadius: 2,
} as const;

/* ─── Medidas de pantalla del rediseño ─── */

/**
 * Medidas que la especificación da pantalla por pantalla, con nombre. Las que
 * la especificación no fija van marcadas como tales.
 */
export const layout = {
  header: {
    padY: 12,
    padX: 8,
    /** Nombre del modelo → chevron. No especificado. */
    titleGap: 4,
  },
  empty: {
    /** Cuadrado del logo. */
    logo: 44,
    /** Logo → saludo. */
    greetingGap: 28,
    /** Saludo → nota de privacidad. No especificado. */
    noteGap: 8,
  },
  suggestion: {padY: 12, padX: 14},
  bubble: {padY: 10, padX: 16, maxWidth: '75%'},
  /** Fila de acciones bajo una respuesta. */
  action: {
    /** Zona táctil de copiar; el hitSlop la lleva a los 44. */
    hit: 36,
  },
  reasoning: {
    /** Chevron → «Razonamiento». No especificado. */
    gap: 6,
    /** Cabecera → texto desplegado. No especificado. */
    textTop: 4,
  },
  /** Decoración y fondo de la conversación (Ajustes › apariencia). */
  appearance: {
    /** Miniatura en Ajustes. */
    thumb: 44,
    thumbGap: 12,
    /** Barra «acomodar» sobre el chat: relleno y separación. */
    barPad: 12,
    barGap: 10,
  },
  /** Historial lateral: su ancho sobre el de la pantalla, con tope. */
  drawer: {widthFraction: 0.85, maxWidth: 420},
  /** Markdown de las respuestas. No especificado: medido en el teléfono. */
  markdown: {
    /** Entre bloque y bloque (párrafo, lista, tabla). */
    blockGap: 10,
    /** Aire extra sobre un título. */
    headingTop: 6,
    /** Sangría de cada nivel de lista. */
    indent: 18,
    /** Columna de la viñeta o el número. */
    marker: 22,
    /** Entre elementos de una lista. */
    itemGap: 4,
    /** Barra de una cita y su separación del texto. */
    quoteBar: 3,
    quotePad: 12,
    /** Celdas de una tabla. */
    cellPadX: 10,
    cellPadY: 6,
    /**
     * Ancho de columna: su texto más largo, en caracteres de type.secondary,
     * entre un mínimo y un tope; lo que pasa del tope se parte en líneas.
     * 8.5 cubre mayúsculas y la cabecera en seminegrita: con 7.5, «Neptuno»
     * y «Curso» partían su última letra.
     */
    charWidth: 8.5,
    colMinChars: 3,
    colMaxChars: 26,
  },
  code: {
    /** Sangría interna del bloque. No especificado. */
    pad: 12,
    /** Separación con la prosa de alrededor. No especificado. */
    gap: 12,
  },
  composer: {
    marginX: 12,
    marginBottom: 28,
    padTop: 14,
    padLeft: 16,
    padRight: 10,
    padBottom: 10,
    /** Campo de texto → fila de controles. No especificado. */
    rowGap: 8,
    /** Franja «editando mensaje · cancelar» encima del cuadro. */
    editPadX: 16,
    editGap: 6,
    /** Entre controles de la misma fila. No especificado. */
    controlGap: 8,
    /** Botones redondos: adjuntar, enviar, detener. */
    button: 36,
    /** Tope al que deja de crecer el campo: cinco líneas de 16 × 1.45. */
    inputMaxHeight: 116,
  },
  /** Imagen adjunta: miniatura en el cuadro de texto y en el mensaje. */
  attachment: {thumb: 56, image: 180},
  /** Tarjeta de un documento adjunto, en el cuadro de texto y en el mensaje. */
  fileCard: {padY: 8, padX: 12},
  /**
   * El robot del menú: dibujado en una grilla de 16 (como los iconos pixel),
   * de 44 en una zona táctil de 48.
   */
  robot: {size: 44, touch: 48, grid: 16},
  /** Píldoras de la conversación: el modelo cargado y la velocidad. */
  pill: {height: 28, padX: 12, padY: 5, gap: 6, dot: 6},
  /** Tarjeta de métricas que despliega la píldora de velocidad. */
  statsCard: {padY: 10, padX: 12},
  /** Historial: buscador, nueva conversación, grupos por fecha y filas. */
  history: {
    padTop: 12,
    searchHeight: 44,
    searchPadX: 14,
    searchGap: 10,
    newChatHeight: 48,
    newChatTop: 10,
    groupTop: 20,
    groupLabelBottom: 6,
    groupLabelIndent: 4,
    rowGap: 2,
    rowPadY: 10,
    rowPadX: 12,
    rowLineGap: 3,
    rowSideGap: 8,
    footerTop: 14,
    footerBottom: 20,
  },
  /** Ajustes: secciones en tarjetas, con la etiqueta encima. */
  settingsUi: {
    padTop: 12,
    headerGap: 10,
    sectionsGap: 28,
    labelGap: 8,
    labelIndent: 4,
    cardPad: 16,
    rowGap: 12,
    ctxGap: 10,
    helpGap: 4,
    switchGap: 16,
    helpLineHeight: 17.4,
    pillPadY: 6,
    pillPadX: 12,
    pillGap: 8,
    stepButtonWidth: 44,
    stepButtonHeight: 36,
    stepSize: 18,
    stepValueMin: 28,
    promptLineHeight: 21,
    promptInputPad: 12,
    editPadX: 16,
    editHeight: 36,
    primaryPadX: 18,
    primaryHeight: 40,
    emptyLineHeight: 18.9,
    noteGap: 10,
    noteLineHeight: 18,
    noteIconTop: 2,
    bottom: 32,
  },
  /** Registro: filtros en una fila y las líneas en tarjetas. */
  logUi: {
    chipsTop: 14,
    chipGap: 8,
    chipPadX: 14,
    chipHeight: 34,
    listTop: 12,
    rowGap: 6,
    rowPadY: 10,
    rowPadX: 12,
    rowLineGap: 4,
    textLineHeight: 18,
    collapsedLines: 4,
    bottom: 24,
  },
  /** Interruptor: pista de 48×28 y perilla de 22. */
  toggle: {width: 48, height: 28, knob: 22, pad: 3},
  /**
   * Deslizador de temperatura. La maqueta usa el de la plataforma y no fija
   * pista ni perilla: la perilla es la del interruptor.
   */
  slider: {height: 24, track: 4, knob: 22, hitSlop: 10},
  /** Etiquetas de sección en mayúsculas: un poco de aire entre letras. */
  sectionTracking: 0.72,
  /** Franja del tema bajo la cabecera: tres tramos de igual ancho. */
  band: {height: 6},
  /**
   * Tarjeta del selector de tema en Ajustes: una miniatura con el fondo, la
   * franja y un punto del robot, y el nombre debajo.
   */
  themeCard: {
    width: 88,
    thumb: 64,
    dot: 10,
    /** Margen de la franja y el punto dentro de la miniatura. */
    inset: 8,
    gap: 12,
    /** Borde de la elegida, en text.primary. */
    selected: 2,
    nameTop: 6,
  },
  /** Avisos y preguntas (components/Dialog), con la forma de `composer`. */
  dialog: {
    padTop: 18,
    title: {fontSize: 17, lineHeight: 23},
    messageTop: 6,
    message: {fontSize: 15, lineHeight: 22},
    menuTop: 8,
    pairTop: 14,
    pillPadX: 18,
  },
  /** Píldora de «contenido nuevo abajo». No especificada. */
  jump: {padX: 14, bottom: 12, gap: 6},
  stream: {
    /**
     * Holgura para dar por bueno que la vista sigue pegada al fondo: lo justo
     * para que un rebote no suelte el seguimiento.
     */
    bottomSlack: 12,
  },
} as const;

/* ─── Medidas de las pantallas anteriores al rediseño ─── */

/**
 * Medidas del diseño de terminal que siguen usando las pantallas mientras no
 * les llega su fase del rediseño. Cada fase borra el bloque de su pantalla al
 * restilizarla; cuando no quede ninguna, este objeto desaparece.
 */
export const metric = {
  /** Sangría tras el trazo de una cita. */
  quote: 14,
  /** Hueco al pie de una lista desplazable. */
  listBottom: 24,
  header: {
    /** Hueco sobre el título, bajo la barra del sistema. */
    top: 6,
    /** Subtítulo de metadatos bajo el título. */
    metaTop: 7,
    /** Cabecera del selector: cierra más abajo. */
    bottomLoose: 14,
  },
  turn: {
    /** Hueco superior de una lista. */
    top: 20,
  },
  status: {
    /** Separación entre datos de una fila. */
    gap: 18,
  },
  footer: {
    /** Hueco entre los elementos de una fila de entrada. */
    inputGap: 11,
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
    /** Para que las casillas no se peguen. */
    sliderTracking: 0.3,
    /** 26 de alto + 9 arriba y abajo = 44 de zona táctil. */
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
    /** Cuadro «+» a la derecha de un .gguf: opciones como el lector de imágenes. */
    optionsWidth: 56,
    /** Pie del selector. */
    actionY: 15,
    noteTop: 13,
    noteBottom: 26,
  },
} as const;
