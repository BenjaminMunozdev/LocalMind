/**
 * Plan de carga de un .gguf según la memoria que el sistema puede dar.
 *
 * En CPU, llama.cpp reordena los pesos al cargar (el "repack" de
 * CPU_REPACK) para usar los kernels rápidos de ARM. Ese reordenamiento es una
 * copia aparte en memoria anónima, del tamaño de casi todo el modelo, además
 * del archivo mapeado. Y el buffer de cómputo crece con n_ubatch: con 512 son
 * unos 500 MB, casi todo los logits de un vocabulario de 250k tokens.
 *
 * Medido en un POCO F6 (8 GB) con Qwen3.5-4B Q4_K_M: 2,6 GB mapeados + 2,6 GB
 * de repack + 0,5 GB de cómputo no caben en lo que deja el sistema, y el
 * proceso vive entrando y saliendo del swap a 0,1-1 tok/s; el lmkd mata la app
 * cerca del final de la carga. Sin repack y con n_ubatch 128 el mismo modelo
 * da 8 tok/s sin swap. El precio es el prompt: los kernels sin reordenar lo
 * procesan a la mitad de velocidad.
 *
 * Por eso se elige con la memoria libre a la vista: con holgura, repack y
 * lote grande; si no, sin repack y lote chico. Sin datos, lo prudente.
 */

const MiB = 1024 * 1024;

/** n_ubatch con repack: el valor por defecto de llama.cpp. */
export const UBATCH_FULL = 512;
/** n_ubatch sin repack: el buffer de cómputo baja a una cuarta parte. */
export const UBATCH_LEAN = 128;

/**
 * Cómputo por token del micro-lote. Medido: 504 MiB con 512 y 126 MiB con 128
 * (Qwen3.5, 248k de vocabulario); 527 y 134 con Gemma 4 (262k). Con
 * vocabularios más chicos sobra, que es el lado bueno para equivocarse.
 */
const COMPUTE_PER_UBATCH_TOKEN = MiB;

/**
 * Caché KV por token de contexto. Medido: 32 KiB en Qwen3.5-4B y 26 KiB en
 * Gemma 4 E4B; un 8B denso con f16 llega a 128 KiB. 64 KiB cubre los
 * modelos de 4B con margen.
 */
const KV_PER_TOKEN = 64 * 1024;

/** El resto del proceso: React Native, la interfaz, la plantilla jinja. */
const OVERHEAD = 256 * MiB;

/** Bytes de los expertos enrutados de un MoE. */
export interface ExpertBytes {
  total: number;
  /** Los que usa un token: los elegidos de cada capa. */
  perToken: number;
}

export interface LoadPlan {
  /** Si se deja a llama.cpp reordenar los pesos (no_extra_bufts = !repack). */
  repack: boolean;
  nUbatch: number;
  /** Lo que se estima que va a ocupar, en bytes; 0 si no se pudo estimar. */
  needBytes: number;
  /** Si la estimación entra en la memoria libre. Sin datos, true. */
  fits: boolean;
  /**
   * Un MoE que no cabe entero: los expertos se leen del almacenamiento
   * mientras responde. También con `fits` en false, que es cuando más falta
   * hace: cargado como los demás, con 1,9 GB libres escribía a 0,1 tok/s.
   */
  fromStorage?: boolean;
}

/**
 * Memoria estimada de un modelo cargado con o sin repack. `modelBytes` es lo
 * que ocupará, no lo que pesa el archivo: las tablas que se leen por filas ya
 * vienen descontadas (models/footprint).
 */
export function estimateNeedBytes(
  modelBytes: number,
  nCtx: number,
  repack: boolean,
): number {
  const ubatch = repack ? UBATCH_FULL : UBATCH_LEAN;
  return (
    modelBytes * (repack ? 2 : 1) +
    ubatch * COMPUTE_PER_UBATCH_TOKEN +
    nCtx * KV_PER_TOKEN +
    OVERHEAD
  );
}

/**
 * Lo que un modelo ya cargado devuelve con seguridad al soltarlo, para
 * sumarlo a lo libre antes de cargar otro: solo la copia reordenada. El
 * archivo mapeado el sistema ya lo cuenta como libre, y el cómputo y la KV se
 * estiman por lo alto: sumarlos inflaba lo libre y el aviso no salía en un
 * caso justo (medido: el Nemotron con el Qwen cargado). Antes de cargar es
 * mejor quedarse corto.
 */
export function estimateReleasableBytes(
  modelBytes: number | null,
  repack: boolean,
): number {
  return repack ? modelBytes ?? 0 : 0;
}

/* ─── LiteRT-LM ─── */

/**
 * LiteRT-LM no reordena nada: mapea los pesos, los sube a la GPU si va en
 * GPU, y reserva la caché KV para `maxNumTokens` al empezar.
 *
 * Medido en el POCO F6 (pico de RSS del proceso, ventana de 2048):
 * - gemma-4-E2B-it-gpu.litertlm (2,34 GB) en GPU: 2,0 GB, 877 MB de ellos
 *   en la GPU.
 * - gemma-4-E2B-it.litertlm (2,59 GB) en GPU: 0,7 GB; en CPU: 1,6 GB.
 *
 * El peor caso fue un 85 % del archivo, con la app incluida. 0,8 del archivo
 * más la KV y lo fijo de la app lo cubre; la primera estimación (el archivo
 * entero más 512 MB) avisaba de 3 GB para algo que ocupó 1,6.
 */
const LITERT_WEIGHTS_FRACTION = 0.8;
const LITERT_OVERHEAD = 256 * MiB;

export function estimateLiteRtNeedBytes(modelBytes: number, nCtx: number): number {
  return modelBytes * LITERT_WEIGHTS_FRACTION + nCtx * KV_PER_TOKEN + LITERT_OVERHEAD;
}

/**
 * Un .litertlm int8 en GPU ocupa más que su archivo: la GPU no trabaja en
 * int8 y guarda los pesos al doble de tamaño. Medido el 2026-12-11 en el
 * POCO F6: Qwen3.5-2B_int8.litertlm (2,0 GB), que en CPU pediría ~1,9 GB, en
 * GPU llevó la app a 2,4 GB, casi todo en swap, sin terminar de cargar en
 * 2,5 min; la memoria libre cayó de 3,4 GB a 440 MB y el lmkd cerró la app
 * en pantalla. Los int4 y mixtos (Gemma E2B, E4B, Qwen 0.8B mixed48) no.
 */
const LITERT_INT8_GPU_FACTOR = 2;

/** El nombre del archivo dice int8 (o q8), como publica litert-community. */
export function isInt8LiteRt(path: string): boolean {
  const name = path.split('/').pop() ?? path;
  return /(^|[^a-z0-9])(int8|q8)([^a-z0-9]|$)/i.test(name);
}

/** Lo que pide un .litertlm en GPU (ver isInt8LiteRt). */
export function estimateLiteRtGpuNeedBytes(
  modelBytes: number,
  nCtx: number,
  path: string,
): number {
  if (!isInt8LiteRt(path)) {
    return estimateLiteRtNeedBytes(modelBytes, nCtx);
  }
  return modelBytes * LITERT_INT8_GPU_FACTOR + nCtx * KV_PER_TOKEN + LITERT_OVERHEAD;
}

/**
 * Un .litertlm que pide más que esta fracción de la RAM total satura el
 * teléfono en GPU, aunque quepa en lo libre: la GPU guarda su propia copia de
 * los pesos. Medido el 2026-12-10 en el POCO F6 (7,1 GB), con el lmkd
 * cerrando procesos con la app en pantalla: Gemma E4B (pide ~3,2 GB, el 45 %)
 * en GPU, 60-100 por minuto, servicios del sistema incluidos; en CPU, ninguno
 * pasada la carga. E2B (~2,4 GB, el 34 %) en GPU, 7-13 y ningún servicio.
 */
export const GPU_STRAIN_FRACTION = 0.4;

export function strainsGpu(needBytes: number, totalBytes: number): boolean {
  return totalBytes > 0 && needBytes > totalBytes * GPU_STRAIN_FRACTION;
}

/** Si un .litertlm cabe en lo libre. Sin datos, sí. */
export function planLiteRtLoad(input: {
  modelBytes: number | null;
  availBytes: number | null;
  nCtx: number;
}): {needBytes: number; fits: boolean} {
  const {modelBytes, availBytes, nCtx} = input;
  if (!modelBytes || modelBytes <= 0 || availBytes == null) {
    return {needBytes: 0, fits: true};
  }
  const needBytes = estimateLiteRtNeedBytes(modelBytes, nCtx);
  return {needBytes, fits: needBytes <= availBytes};
}

interface PlanInput {
  modelBytes: number | null;
  availBytes: number | null;
  nCtx: number;
  /** Los expertos que van dentro de `modelBytes`, si es un MoE. */
  experts?: ExpertBytes | null;
}

export function planLoad(input: PlanInput): LoadPlan {
  const {modelBytes, availBytes, nCtx} = input;
  if (!modelBytes || modelBytes <= 0 || availBytes == null) {
    return planLean(input);
  }
  // Siempre con el modelo entero: el repack copiaría también los expertos.
  const full = estimateNeedBytes(modelBytes, nCtx, true);
  if (full <= availBytes) {
    return {repack: true, nUbatch: UBATCH_FULL, needBytes: full, fits: true};
  }
  return planLean(input);
}

/**
 * El plan sin repack. Un MoE que no cabe entero cuenta la parte densa más los
 * expertos de un token: con menos, un mismo token se los quita a sí mismo.
 * Medido en Qwen3.6-35B-A3B Q2 (11,5 GiB): son 0,32 de sus 10,14 GiB de
 * expertos (8 de 256 por capa), y cargó con un mínimo de 2,5 GiB libres.
 *
 * Ese MoE va con el micro-lote grande: cada uno recorre casi todos los
 * expertos, y con 128 los leía varias veces del almacenamiento. Medido con un
 * mensaje de 396 tokens: 17 GB leídos en vez de 26, y la misma memoria propia
 * (unos 300 MB), así que la estimación no cambia.
 */
export function planLean(input: PlanInput): LoadPlan {
  const {modelBytes, availBytes, nCtx, experts} = input;
  const lean = {repack: false, nUbatch: UBATCH_LEAN};
  if (!modelBytes || modelBytes <= 0 || availBytes == null) {
    // Sin saber cuánto pesa o cuánto hay, el modo que no duplica los pesos.
    return {...lean, needBytes: 0, fits: true};
  }
  const needBytes = estimateNeedBytes(modelBytes, nCtx, false);
  if (needBytes <= availBytes || !experts) {
    return {...lean, needBytes, fits: needBytes <= availBytes};
  }
  const partial = needBytes - experts.total + experts.perToken;
  return {
    repack: false,
    nUbatch: UBATCH_FULL,
    needBytes: partial,
    fits: partial <= availBytes,
    fromStorage: true,
  };
}

/**
 * Cuánto de la RAM total puede llegar a tener una app en pantalla si el
 * sistema cierra todo lo que se puede cerrar.
 *
 * Medido en el POCO F6 (7,1 GB que ve el kernel, dumpsys meminfo) con
 * Instagram delante: el kernel 1,3 GB, los procesos nativos 1,3, el sistema
 * y los persistentes 1,3, y lo visible (launcher, teclado, servicios de
 * Google) 0,9 no los cierra el lmkd por una app en pantalla. Lo libre más lo
 * que sí cierra (la app de delante al pasar atrás, servicios, caché) sumaba
 * unos 4,5 GB, el 60 % del total. El zram le saca algo más al sistema, así
 * que es un piso, no un techo.
 */
export const USABLE_TOTAL_FRACTION = 0.6;

export function usableTotalBytes(totalBytes: number): number {
  return totalBytes * USABLE_TOTAL_FRACTION;
}
