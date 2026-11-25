/**
 * Canonical JSON (RFC 8785): what every signature in this package is over. Objects have their
 * keys sorted by UTF-16 code units, there is no white space, numbers print as JavaScript prints
 * them (which is the RFC's rule), and strings use the shortest escapes.
 *
 * Anything JSON cannot say (undefined, NaN, Infinity, bigint, functions, symbols, class
 * instances, lone surrogates) throws, so two different values never share one text.
 */
export function canonicalize(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new Error('canonical JSON: number is not finite');
      return JSON.stringify(value);
    case 'string':
      if (!wellFormed(value)) throw new Error('canonical JSON: string has a lone surrogate');
      return JSON.stringify(value);
    case 'object':
      break;
    default:
      throw new Error(`canonical JSON: a ${typeof value} cannot be signed`);
  }
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (let i = 0; i < value.length; i++) {
      if (!(i in value)) throw new Error('canonical JSON: array has a hole');
      items.push(canonicalize(value[i]));
    }
    return `[${items.join(',')}]`;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    throw new Error('canonical JSON: only plain objects can be signed');
  }
  const record = value as Record<string, unknown>;
  const parts = Object.keys(record)
    .sort()
    .map((key) => {
      if (!wellFormed(key)) throw new Error('canonical JSON: key has a lone surrogate');
      return `${JSON.stringify(key)}:${canonicalize(record[key])}`;
    });
  return `{${parts.join(',')}}`;
}

/** No lone surrogates: every high one is followed by a low one and no low one stands alone. */
function wellFormed(text: string): boolean {
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);
}
