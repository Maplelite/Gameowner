/**
 * Reads JSON text and refuses what two readers could read differently: a member name used
 * twice in one object (`JSON.parse` keeps the last, other readers keep the first). Everything
 * else is as `JSON.parse` reads it; the signature is over the canonical form of the value, so
 * white space, number spellings and string escapes do not change what was signed.
 * Throws on anything that is not JSON.
 */
export function parseStrict(text: string): unknown {
  const value: unknown = JSON.parse(text); // refuses everything that is not JSON
  scan(text);
  return value;
}

/** Walks text that is already known to be JSON and throws on a repeated name in one object. */
function scan(text: string): void {
  let at = 0;
  const skip = () => {
    while (at < text.length && ' \t\n\r'.includes(text[at] as string)) at++;
  };
  const string = (): string => {
    const start = at;
    at++; // the opening quote
    while (text[at] !== '"') at += text[at] === '\\' ? 2 : 1;
    at++;
    return JSON.parse(text.slice(start, at)) as string;
  };
  const value = (): void => {
    skip();
    const c = text[at];
    if (c === '{') {
      at++;
      const names = new Set<string>();
      skip();
      if (text[at] === '}') {
        at++;
        return;
      }
      for (;;) {
        skip();
        const name = string();
        if (names.has(name)) throw new Error('duplicate member name');
        names.add(name);
        skip();
        at++; // the colon
        value();
        skip();
        if (text[at++] === '}') return;
      }
    } else if (c === '[') {
      at++;
      skip();
      if (text[at] === ']') {
        at++;
        return;
      }
      for (;;) {
        value();
        skip();
        if (text[at++] === ']') return;
      }
    } else if (c === '"') {
      string();
    } else {
      while (at < text.length && !',]} \t\n\r'.includes(text[at] as string)) at++;
    }
  };
  value();
}
