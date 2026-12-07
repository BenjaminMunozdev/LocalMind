/**
 * Plan de carga según la memoria libre. Los casos salen de lo medido en un
 * POCO F6 (8 GB): ahí el repack duplicaba los pesos y el modelo vivía en el
 * swap.
 *
 * @format
 */

import {
  estimateNeedBytes,
  planLoad,
  UBATCH_FULL,
  UBATCH_LEAN,
} from '../src/lib/engines/loadPlan';

const GiB = 1024 ** 3;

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
