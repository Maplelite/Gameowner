import { defineContentType, z } from '@mmorpg/sdk';

/** What the filter does with a word: stars it out, or refuses the whole line. */
export const WORD_ACTIONS = ['mask', 'block'] as const;
/** Where a word matches: as a whole word only, or inside longer words too. */
export const WORD_MATCHES = ['word', 'part'] as const;

/**
 * One word of the chat filter (B7.3, design 2.14.2), a list the editor edits. `mask` stars
 * the word out (each letter a `*`); `block` refuses the line and says so to the speaker.
 * `match: word` matches the word alone (so a name that holds it is left as it is); `part`
 * also matches inside longer words. Case does not matter.
 */
export const chatWords = defineContentType({
  id: 'chat.word',
  table: 'chat_words',
  key: 'word',
  schemaVersion: 1,
  schema: z.object({
    word: z.string().trim().min(1).max(64),
    action: z.enum(WORD_ACTIONS).default('mask'),
    match: z.enum(WORD_MATCHES).default('word'),
  }),
  validate(rows, ctx) {
    const seen = new Map<string, string>();
    for (const r of rows) {
      const folded = r.word.normalize('NFKC').toLowerCase();
      const other = seen.get(folded);
      if (other !== undefined) ctx.error(`the same word as ${other}`, r.word);
      seen.set(folded, r.word);
    }
  },
});

export type ChatWord = z.output<typeof chatWords.schema>;
