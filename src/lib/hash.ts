/** FNV-1a de 32 bits. Barato y suficiente para discriminar nombres. */
export function shortHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    /* eslint-disable no-bitwise -- FNV-1a se define sobre operaciones de bits */
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
    /* eslint-enable no-bitwise */
  }
  return h.toString(36);
}
