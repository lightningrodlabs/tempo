/** One console argument as text. It never throws: a cyclic object or a BigInt gives String(value). */
export function argText(a: unknown): string {
  if (typeof a === 'string') return a;
  if (a instanceof Error) return a.message;
  try {
    return JSON.stringify(a) ?? String(a);
  } catch {
    return String(a);
  }
}
