/**
 * Plan de carga según la memoria libre. Los casos salen de lo medido en un
 * POCO F6 (8 GB): ahí el repack duplicaba los pesos y el modelo vivía en el
 * swap.
 *
 * @format
 */

import {
  estimateLiteRtGpuNeedBytes,
  estimateLiteRtNeedBytes,
  estimateNeedBytes,
  isInt8LiteRt,
  strainsGpu,
  planLiteRtLoad,
  planLoad,
  UBATCH_FULL,
  UBATCH_LEAN,
} from '../src/lib/engines/loadPlan';

const GiB = 1024 ** 3;

describe('un MoE más grande que la memoria', () => {
  // q36-q2-full.gguf en el POCO F6.
  const q36 = {
    modelBytes: 11.23 * GiB,
    experts: {total: 10.14 * GiB, perToken: 0.32 * GiB},
  };

  it('cuenta la parte densa y los expertos de un token', () => {
    const plan = planLoad({...q36, availBytes: 2.5 * GiB, nCtx: 4096});
    expect(plan).toMatchObject({fits: true, fromStorage: true, nUbatch: UBATCH_FULL});
    expect(plan.needBytes).toBeLessThan(2.1 * GiB);
  });

  it('nunca se reordena, aunque la parte densa quepa dos veces', () => {
    // La densa con repack pide ~3,7 GiB: con 6 u 11 libres, parecería que sobra.
    for (const free of [2.5, 6, 11]) {
      const plan = planLoad({...q36, availBytes: free * GiB, nCtx: 4096});
      expect(plan).toMatchObject({repack: false, fromStorage: true});
    }
  });

  it('si ni la parte densa cabe, no cabe, pero igual lee del almacenamiento', () => {
    const plan = planLoad({...q36, availBytes: 1.5 * GiB, nCtx: 4096});
    expect(plan).toMatchObject({fits: false, fromStorage: true, nUbatch: UBATCH_FULL});
  });

  it('si cabe entero, va como cualquier otro', () => {
    for (const free of [12, 30]) {
      const memory = {modelBytes: q36.modelBytes, availBytes: free * GiB, nCtx: 4096};
      expect(planLoad({...memory, experts: q36.experts})).toEqual(planLoad(memory));
    }
  });
});

describe('planLoad', () => {
  it('con holgura, repack y micro-lote grande', () => {
    const plan = planLoad({modelBytes: 2.6 * GiB, availBytes: 8 * GiB, nCtx: 4096});
    expect(plan).toMatchObject({repack: true, nUbatch: UBATCH_FULL, fits: true});
  });

  it('Q4_K_M de 2,6 GB con 3,8 GB libres: sin repack, y cabe', () => {
    const plan = planLoad({modelBytes: 2.6 * GiB, availBytes: 3.8 * GiB, nCtx: 4096});
    expect(plan).toMatchObject({repack: false, nUbatch: UBATCH_LEAN, fits: true});
  });

  it('el mismo modelo con 1,5 GB libres no cabe ni sin repack', () => {
    const plan = planLoad({modelBytes: 2.6 * GiB, availBytes: 1.5 * GiB, nCtx: 4096});
    expect(plan).toMatchObject({repack: false, fits: false});
    expect(plan.needBytes).toBeGreaterThan(1.5 * GiB);
  });

  it('sin tamaño o sin memoria libre, lo prudente y sin aviso', () => {
    for (const input of [
      {modelBytes: null, availBytes: 8 * GiB},
      {modelBytes: 2 * GiB, availBytes: null},
      {modelBytes: 0, availBytes: 8 * GiB},
    ]) {
      expect(planLoad({...input, nCtx: 4096})).toEqual({
        repack: false,
        nUbatch: UBATCH_LEAN,
        needBytes: 0,
        fits: true,
      });
    }
  });

  it('el repack cuenta los pesos dos veces y el contexto suma', () => {
    const lean = estimateNeedBytes(2 * GiB, 4096, false);
    const full = estimateNeedBytes(2 * GiB, 4096, true);
    expect(full - lean).toBeGreaterThan(2 * GiB);
    expect(estimateNeedBytes(2 * GiB, 8192, false)).toBeGreaterThan(lean);
  });
});

describe('planLiteRtLoad', () => {
  it('sin datos, cabe', () => {
    expect(planLiteRtLoad({modelBytes: null, availBytes: 4 * GiB, nCtx: 4096})).toEqual({
      needBytes: 0,
      fits: true,
    });
    expect(planLiteRtLoad({modelBytes: 2 * GiB, availBytes: null, nCtx: 4096}).fits).toBe(true);
  });

  it('cubre lo medido en el POCO F6, sin la copia de llama.cpp', () => {
    const GB = 1e9;
    // El peor pico medido: 2,0 GB con el archivo -gpu de 2,34 GB.
    expect(estimateLiteRtNeedBytes(2.34 * GB, 2048)).toBeGreaterThan(2.0 * GiB);
    // El genérico, 1,6 GB de pico en CPU: no debe pedir los 3 GB de antes.
    expect(estimateLiteRtNeedBytes(2.59 * GB, 2048)).toBeLessThan(2.6 * GiB);
    const need = estimateLiteRtNeedBytes(2.5 * GiB, 4096);
    expect(need).toBeLessThan(estimateNeedBytes(2.5 * GiB, 4096, true));
    expect(estimateLiteRtNeedBytes(2.5 * GiB, 8192)).toBeGreaterThan(need);
    expect(planLiteRtLoad({modelBytes: 2.5 * GiB, availBytes: need, nCtx: 4096}).fits).toBe(true);
    expect(planLiteRtLoad({modelBytes: 2.5 * GiB, availBytes: need - 1, nCtx: 4096}).fits).toBe(
      false,
    );
  });
});

describe('strainsGpu', () => {
  // Lo medido en el POCO F6 (7,12 GB) con 4096 tokens de ventana.
  const total = 7.12 * GiB;

  it('un int8 satura en GPU aunque su archivo sea chico', () => {
    const path = '/data/models/Qwen3.5-2B_int8.z23lz4.litertlm';
    // En CPU pide lo de siempre; en GPU, los pesos al doble.
    expect(strainsGpu(estimateLiteRtNeedBytes(1.97 * GiB, 4096), total)).toBe(false);
    expect(strainsGpu(estimateLiteRtGpuNeedBytes(1.97 * GiB, 4096, path), total)).toBe(true);
    // Un int4 o mixto no cambia.
    const e2b = '/data/models/gemma-4-E2B-it.16swzk0.litertlm';
    expect(estimateLiteRtGpuNeedBytes(2.41 * GiB, 4096, e2b)).toBe(
      estimateLiteRtNeedBytes(2.41 * GiB, 4096),
    );
  });

  it('reconoce int8 por el nombre, no por cualquier 8', () => {
    expect(isInt8LiteRt('Qwen3.5-2B_int8.litertlm')).toBe(true);
    expect(isInt8LiteRt('gemma3-1b-it-q8.litertlm')).toBe(true);
    expect(isInt8LiteRt('gemma3-1b-it-int4.litertlm')).toBe(false);
    expect(isInt8LiteRt('Qwen3.5-0.8B_mixed48_h1024.litertlm')).toBe(false);
    expect(isInt8LiteRt('/models/int8/gemma-4-E2B-it.litertlm')).toBe(false);
  });

  it('Gemma E4B satura en GPU; E2B, genérico o «-gpu», no', () => {
    expect(strainsGpu(estimateLiteRtNeedBytes(3.65 * GiB, 4096), total)).toBe(true);
    expect(strainsGpu(estimateLiteRtNeedBytes(2.59 * GiB, 4096), total)).toBe(false);
    expect(strainsGpu(estimateLiteRtNeedBytes(2.34 * GiB, 4096), total)).toBe(false);
  });

  it('sin RAM total conocida, no avisa', () => {
    expect(strainsGpu(10 * GiB, 0)).toBe(false);
  });
});
