import { labels } from './labels.js';
import { sameText } from './keys.js';
import { licenceIsRevoked } from './revocation.js';
import { accept, refuse, type Checked } from './result.js';
import { licenceBody, time, type CertificateBody, type LicenceBody } from './schema.js';
import { checkKeyDates, openSigned, type Trust } from './verify.js';

/** A licence lasts at most 14 days (3.1, 3.4), unless it is `hosted`. */
export const maxLicenceMs = 14 * 24 * 60 * 60 * 1000;

/** How far ahead of the clock a licence's start may be (clocks differ a little). */
export const clockSkewMs = 5 * 60 * 1000;

/** What the one asking knows about itself. Each part given is compared with the licence. */
export interface LicenceExpect {
  install: string;
  /** The Postgres system identifier of this install's database. */
  database: string;
  /** The agent knows its machine id; the game server does not ask for it. */
  machine?: string;
  role?: 'live' | 'test';
  /**
   * The nonce the caller has on record for this install's current licence (the hub passes the
   * last nonce it issued). The checked licence must carry exactly that nonce.
   */
  nonce?: string;
  /**
   * Hosted licences (issued by the hub for its own machines) are taken only here. A licensed
   * build leaves this off and refuses them (3.1).
   */
  acceptHosted?: boolean;
}

export interface CheckedLicence {
  licence: LicenceBody;
  certificate: CertificateBody;
}

/**
 * Checks a licence (3.1, 3.2, 3.3): JSON text or a parsed value `{ body, signature, certificate }`.
 *
 * It is refused unless: the certificate is the root's, for the purpose `licence`, and its key is
 * not revoked; the signature is over `kc-licence-1` and the canonical JSON; the licence is not
 * revoked; it is for this install and database (and machine and role, when asked); it has
 * started and not ended; it lasts at most 14 days and lies inside its key certificate's dates.
 *
 * A `hosted` licence does not lapse by date, so a late key ceremony or a fault at the hub cannot
 * stop a paying game: it needs no end in the future, no 14-day limit, and only that its key was
 * certified on the day it was issued. A revoked key or licence still refuses it.
 */
export function verifyLicence(
  input: unknown,
  options: { trust: Trust; now: Date; expect: LicenceExpect },
): Checked<CheckedLicence> {
  const { trust, expect } = options;
  const now = options.now.getTime();
  const opened = openSigned(labels.licence, 'licence', licenceBody, input, trust);
  if (!opened.ok) return opened;
  const { body: licence, certificate } = opened.value;

  if (licenceIsRevoked(trust.revocations, licence.licence)) {
    return refuse('licence-revoked', `licence ${licence.licence} is revoked`);
  }
  if (licence.hosted && !expect.acceptHosted) {
    return refuse('hosted-refused', 'this build does not take hosted licences');
  }
  if (!sameText(licence.install, expect.install)) {
    return refuse('wrong-install', 'the licence is for another install');
  }
  if (!sameText(licence.database, expect.database)) {
    return refuse('wrong-database', 'the licence is for another database');
  }
  if (expect.machine !== undefined && !sameText(licence.machine, expect.machine)) {
    return refuse('wrong-machine', 'the licence is for another machine');
  }
  if (expect.role !== undefined && licence.role !== expect.role) {
    return refuse('wrong-role', `the licence is for a ${licence.role} install`);
  }
  if (expect.nonce !== undefined && !sameText(licence.nonce, expect.nonce)) {
    return refuse('wrong-nonce', 'the licence does not continue the nonce chain');
  }

  const issuedAt = time(licence.issuedAt);
  const expiresAt = time(licence.expiresAt);
  if (issuedAt > now + clockSkewMs) return refuse('not-yet-valid', 'the licence starts later');
  if (expiresAt <= issuedAt) return refuse('malformed', 'the licence ends before it starts');

  if (licence.hosted) {
    const dates = checkKeyDates(certificate, issuedAt);
    if (!dates.ok)
      return refuse('outside-key-dates', 'the licence was not issued within its key dates');
    return accept({ licence, certificate });
  }

  if (expiresAt - issuedAt > maxLicenceMs) {
    return refuse('too-long', 'the licence lasts over 14 days');
  }
  if (issuedAt < time(certificate.notBefore) || expiresAt > time(certificate.notAfter)) {
    return refuse('outside-key-dates', 'the licence is not inside its key certificate dates');
  }
  if (now >= expiresAt) return refuse('expired', 'the licence has ended');
  const keyDates = checkKeyDates(certificate, now, clockSkewMs);
  if (!keyDates.ok) return keyDates;
  return accept({ licence, certificate });
}
