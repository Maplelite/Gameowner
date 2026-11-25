import { z } from 'zod';
import { canonicalize } from './canonical.js';
import { checkSignature, ed25519PublicKey, signedBytes } from './keys.js';
import { accept, refuse, type Checked } from './result.js';
import { parseInput, type Trust } from './verify.js';

const rootEnvelope = z
  .object({ body: z.unknown(), signature: z.string().min(1).max(200) })
  .strict();

/** Checks a document the root signed itself (a revocation list, a floor): no certificate. */
export function openRootSigned<S extends z.ZodTypeAny>(
  label: string,
  schema: S,
  input: unknown,
  trust: Pick<Trust, 'root'>,
): Checked<z.infer<S>> {
  const read = parseInput(input);
  if (!read.ok) return read;
  const envelope = rootEnvelope.safeParse(read.value);
  if (!envelope.success) return refuse('malformed', 'not a document signed by the root');
  const root = ed25519PublicKey(trust.root);
  if (!root) return refuse('bad-certificate', 'the root key is not an Ed25519 key');
  let bytes: Buffer;
  try {
    bytes = signedBytes(label, canonicalize(envelope.data.body));
  } catch {
    return refuse('malformed', 'the body cannot be written as canonical JSON');
  }
  if (!checkSignature(root, bytes, envelope.data.signature)) {
    return refuse('bad-signature', 'the root did not sign this document');
  }
  const body = schema.safeParse(envelope.data.body);
  if (!body.success) return refuse('malformed', 'the body is not well formed');
  return accept(body.data as z.infer<S>);
}
