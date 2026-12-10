/**
 * Cuándo la vigilancia de memoria corta. Los números son los del POCO F6:
 * threshold de 221 MB (apps en caché) y perceptibles con menos de 110 MB.
 *
 * @format
 */

import {
  describeReading,
  isLowMemory,
  lowFloorBytes,
  nextStrikes,
} from '../src/lib/memoryWatch';

const MiB = 1024 ** 2;
const info = (availMb: number, lowMemory = false, thresholdMb = 221) => ({
  availBytes: availMb * MiB,
  totalBytes: 7 * 1024 * MiB,
  thresholdBytes: thresholdMb * MiB,
  lowMemory,
});

it('el umbral es el doble del threshold, con un piso de 384 MB', () => {
  expect(lowFloorBytes(221 * MiB)).toBe(442 * MiB);
  expect(lowFloorBytes(0)).toBe(384 * MiB);
});

it('es baja bajo el umbral o si el sistema dice lowMemory', () => {
  expect(isLowMemory(info(441))).toBe(true);
  expect(isLowMemory(info(443))).toBe(false);
  expect(isLowMemory(info(2000, true))).toBe(true);
});

it('una lectura normal reinicia la cuenta', () => {
  expect(nextStrikes(0, true)).toBe(1);
  expect(nextStrikes(1, true)).toBe(2);
  expect(nextStrikes(1, false)).toBe(0);
});

it('la línea de registro dice la lectura y la decisión', () => {
  expect(describeReading(info(300), 1)).toBe(
    '[memoria] segundo plano: libre 300 MB · umbral 442 MB · lowMemory false · baja 1/2',
  );
  expect(describeReading(info(280), 2)).toContain('· corta');
  expect(describeReading(info(900), 0)).toContain('· ok');
});
