/**
 * Text of messages (B6.9): a page is a string key (the string table has its text per
 * language) or plain text. Either can hold `{name}` places that the server fills before the
 * client shows it: `{player}` (the player's name), `{gold}`, `{level}` and `{v12}` (the
 * value of variable 12). The server works out only the places the text holds; the client
 * puts them in, whatever the language.
 */
export const PLACE = /\{(\w+)\}/g;

/** The names of the `{name}` places in some texts, once each. */
export function placesIn(texts: readonly string[]): string[] {
  const out = new Set<string>();
  for (const text of texts) {
    for (const m of text.matchAll(PLACE)) out.add(m[1]!);
  }
  return [...out];
}

/** Whether a place is one the server knows how to fill. */
export const KNOWN_PLACE = /^(player|gold|level|v[1-9]\d*)$/;
