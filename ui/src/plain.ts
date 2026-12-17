/**
 * A copy of the value with no reactive proxy in it.
 *
 * Svelte's `$state` wraps arrays and plain objects in a Proxy. Inside Moss, a zome call
 * crosses an iframe bridge that structured-clones the payload, and a Proxy cannot be cloned.
 * Outside Moss the same payload works, so the failure shows only where the tool ships.
 *
 * Arrays, plain objects, Maps and Sets are rebuilt, because those are what `$state` wraps.
 * Typed arrays (every Holochain hash), primitives and class instances pass through unchanged.
 */
export function toPlain<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Date) return value;

  if (Array.isArray(value)) return value.map((v) => toPlain(v)) as unknown as T;
  if (value instanceof Map) {
    return new Map([...value].map(([k, v]) => [toPlain(k), toPlain(v)])) as unknown as T;
  }
  if (value instanceof Set) return new Set([...value].map((v) => toPlain(v))) as unknown as T;

  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = toPlain(v);
  return out as T;
}
