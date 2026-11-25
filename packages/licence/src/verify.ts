import type { KeyObject } from 'node:crypto';
import type { z } from 'zod';
import { canonicalize } from './canonical.js';
import { parseStrict } from './strict-json.js';
import { checkSignature, ed25519PublicKey, signedBytes } from './keys.js';
import { labels } from './labels.js';
import { accept, refuse, type Checked } from './result.js';
import {
  signedCertificate,
  signedEnvelope,
  time,
  type CertificateBody,
  type Purpose,
  type RevocationBody,
} from './schema.js';

/**
 * What a build carries and trusts: the root's public key (SPKI, base64url) and the highest
 * revocation list it has seen. Every agent, game server and editor build holds both (3.2).
 */
export interface Trust {
  /**
   * Must be a constant compiled into the build (the ceremony's public key), never read from the
   * environment, a setting or the database: whoever can set it can sign everything.
   */
  root: string;
  /**
   * The highest list this build has seen. Required, so that leaving it out is a type error and
   * not a build that believes nothing is revoked; pass `null` only when no list exists yet.
   */
  revocations: RevocationBody | null;
}

/** JSON text or an already parsed value, as it arrives from a file, a link or a header. */
export function parseInput(input: unknown): Checked<unknown> {
  if (typeof input !== 'string') return accept(input);
  try {
    return accept(parseStrict(input));
  } catch {
    return refuse('malformed', 'not JSON, or a name is used twice in one object');
  }
}

export interface OpenedCertificate {
  body: CertificateBody;
  key: KeyObject;
}

/**
 * Checks a key certificate: the root's signature over it, the purpose, and the revocation list.
 * Its dates are checked separately (`checkKeyDates`), because a hosted licence is judged at the
 * day it was issued and not at today (3.1).
 */
export function openCertificate(
  input: unknown,
  purpose: Purpose,
  trust: Trust,
): Checked<OpenedCertificate> {
  const parsed = signedCertificate.safeParse(input);
  if (!parsed.success) return refuse('malformed', 'the key certificate is not well formed');
  const { body, signature } = parsed.data;
  const root = ed25519PublicKey(trust.root);
  if (!root) return refuse('bad-certificate', 'the root key is not an Ed25519 key');
  let bytes: Buffer;
  try {
    bytes = signedBytes(labels.certificate, canonicalize(body));
  } catch {
    return refuse('malformed', 'the key certificate cannot be written as canonical JSON');
  }
  if (!checkSignature(root, bytes, signature)) {
    return refuse('bad-certificate', 'the root did not sign this key certificate');
  }
  if (body.purpose !== purpose) {
    return refuse('wrong-purpose', `the key is certified for ${body.purpose}, not ${purpose}`);
  }
  if (trust.revocations?.keys.includes(body.keyId)) {
    return refuse('key-revoked', `key ${body.keyId} is revoked`);
  }
  const key = body.alg === 'Ed25519' ? ed25519PublicKey(body.publicKey) : null;
  if (!key) return refuse('bad-certificate', 'the certified key is not a usable Ed25519 key');
  return accept({ body, key });
}

/** Is `at` (milliseconds) inside the certificate's dates, both days included? A start up to `startSkewMs` ahead of `at` counts (a clock that runs behind); the end gets no such leniency. */
export function checkKeyDates(cert: CertificateBody, at: number, startSkewMs = 0): Checked<true> {
  if (at + startSkewMs < time(cert.notBefore))
    return refuse('key-not-valid-yet', `key ${cert.keyId} starts later`);
  if (at > time(cert.notAfter)) return refuse('key-ended', `key ${cert.keyId} has ended`);
  return accept(true);
}

export interface OpenedDocument<B> {
  body: B;
  certificate: CertificateBody;
}

/**
 * Checks everything about a signed document except its dates: the envelope, the certificate (by
 * the root, for this purpose, not revoked), the signature over `label` and the canonical JSON,
 * the body's shape, and that the body names the certificate's key (`keyId`, when it has one).
 */
export function openSigned<S extends z.ZodTypeAny>(
  label: string,
  purpose: Purpose,
  schema: S,
  input: unknown,
  trust: Trust,
): Checked<OpenedDocument<z.infer<S>>> {
  const read = parseInput(input);
  if (!read.ok) return read;
  const envelope = signedEnvelope.safeParse(read.value);
  if (!envelope.success) return refuse('malformed', 'not a signed document with a certificate');
  const cert = openCertificate(envelope.data.certificate, purpose, trust);
  if (!cert.ok) return cert;
  let bytes: Buffer;
  try {
    bytes = signedBytes(label, canonicalize(envelope.data.body));
  } catch {
    return refuse('malformed', 'the body cannot be written as canonical JSON');
  }
  if (!checkSignature(cert.value.key, bytes, envelope.data.signature)) {
    return refuse('bad-signature', 'the signature does not match the document');
  }
  const body = schema.safeParse(envelope.data.body);
  if (!body.success) return refuse('malformed', 'the body is not well formed');
  const named = (body.data as { keyId?: string }).keyId;
  if (named !== undefined && named !== cert.value.body.keyId) {
    return refuse('key-mismatch', 'the document names another key than its certificate');
  }
  return accept({ body: body.data as z.infer<S>, certificate: cert.value.body });
}
