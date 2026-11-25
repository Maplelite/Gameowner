import { z } from 'zod';

/** Dates are whole seconds in UTC, written `2026-11-07T00:00:00Z`, so one date has one text. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
  .refine((text) => {
    const time = Date.parse(text);
    return Number.isFinite(time) && new Date(time).toISOString() === `${text.slice(0, 19)}.000Z`;
  }, 'not a real date');

export const time = (text: string): number => Date.parse(text);

export const id = z.string().min(1).max(200);

export const purposes = ['licence', 'command', 'release', 'oidc'] as const;
export type Purpose = (typeof purposes)[number];

/**
 * A key certificate: what the root signs for each online key (3.2). The purpose says what the
 * key may sign. Keys for licences, commands and releases are Ed25519; the OpenID Connect key is
 * ES256 (the accounts module checks ID tokens with RS256 or ES256 only).
 */
export const certificateBody = z
  .object({
    v: z.literal(1),
    keyId: id,
    purpose: z.enum(purposes),
    alg: z.enum(['Ed25519', 'ES256']),
    publicKey: z.string().min(1).max(500),
    notBefore: isoDate,
    notAfter: isoDate,
  })
  .strict()
  .refine(
    (body) => (body.purpose === 'oidc') === (body.alg === 'ES256'),
    'wrong algorithm for the purpose',
  );
export type CertificateBody = z.infer<typeof certificateBody>;

export const signedCertificate = z
  .object({ body: certificateBody, signature: z.string().min(1).max(200) })
  .strict();
export type SignedCertificate = z.infer<typeof signedCertificate>;

/** A licence (3.1). */
export const licenceBody = z
  .object({
    v: z.literal(1),
    licence: id,
    customer: id,
    customerName: z.string().max(200),
    plan: id,
    install: id,
    database: z.string().regex(/^\d{1,20}$/),
    machine: id,
    role: z.enum(['live', 'test']),
    hosted: z.boolean(),
    features: z.array(id).max(100),
    limits: z.record(z.string(), z.number().int().nonnegative()),
    nonce: id,
    issuedAt: isoDate,
    renewAfter: isoDate,
    expiresAt: isoDate,
    keyId: id,
  })
  .strict();
export type LicenceBody = z.infer<typeof licenceBody>;

/** A command (2.3). */
export const commandBody = z
  .object({
    v: z.literal(1),
    id,
    machine: id,
    install: id.optional(),
    cmd: z.string().min(1).max(100),
    args: z.record(z.string(), z.unknown()),
    actor: id,
    audit: id,
    issuedAt: isoDate,
    expiresAt: isoDate,
    keyId: id,
  })
  .strict();
export type CommandBody = z.infer<typeof commandBody>;

/** Numbers that order things (lists, floors, releases): whole and exactly representable. */
const sequenceNumber = z.number().int().nonnegative().safe();

/** A numbered revocation list: keys and licences that stop being believed (3.2, 3.4). */
export const revocationBody = z
  .object({
    v: z.literal(1),
    number: sequenceNumber,
    issuedAt: isoDate,
    keys: z.array(id).max(10_000),
    licences: z.array(id).max(100_000),
  })
  .strict();
export type RevocationBody = z.infer<typeof revocationBody>;

/** The release floor (4.5, 7.2): the lowest allowed sequence and the releases withdrawn above it. */
export const floorBody = z
  .object({
    v: z.literal(1),
    number: sequenceNumber,
    issuedAt: isoDate,
    minSequence: sequenceNumber,
    withdrawn: z.array(sequenceNumber).max(10_000),
  })
  .strict();
export type FloorBody = z.infer<typeof floorBody>;

/** A release manifest: this package checks only who signed it and the floor; H5f owns the rest. */
export const releaseBody = z
  .object({
    v: z.literal(1),
    version: z.string().min(1).max(100),
    sequence: sequenceNumber,
  })
  .passthrough();
export type ReleaseBody = z.infer<typeof releaseBody>;

/** A document with the signature and the certificate of the key that made it. */
export interface Signed<T> {
  body: T;
  signature: string;
  certificate: SignedCertificate;
}

/** The loose shape every signed document has, before its body is read. */
export const signedEnvelope = z
  .object({
    body: z.unknown(),
    signature: z.string().min(1).max(200),
    certificate: signedCertificate,
  })
  .strict();
