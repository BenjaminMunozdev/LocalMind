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

/**
 * El tablero del ajedrez escondido (/ajedrez). Va aparte de `color` porque no
 * es parte de la especificación del rediseño: tonos propios, apagados y
 * cálidos como el acento, a medio camino para que se vean las piezas de los
 * dos colores.
 */
export const chessBoard = {
  /**
   * Solo las casillas claras son baldosas; las oscuras son el fondo de la
   * pantalla.
   */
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
  greeting: {fontFamily: fontFamily.semibold, fontSize: 24, lineHeight: 31.2},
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
  /** Menú y lápiz de la cabecera. La especificación no fija su tamaño. */
  header: 22,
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
    /** Entre controles de la misma fila. No especificado. */
    controlGap: 8,
    /** Botones redondos: adjuntar, enviar, detener. */
    button: 36,
    /** Tope al que deja de crecer el campo: cinco líneas de 16 × 1.45. */
    inputMaxHeight: 116,
  },
  /** Imagen adjunta: miniatura en el cuadro de texto y en el mensaje. */
  attachment: {thumb: 56, image: 180},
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
