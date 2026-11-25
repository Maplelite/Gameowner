import { canonicalize } from './canonical.js';
import { labels } from './labels.js';
import { accept, refuse, type Checked } from './result.js';
import { openRootSigned } from './root-signed.js';
import { floorBody, releaseBody, type FloorBody, type ReleaseBody } from './schema.js';
import { checkKeyDates, openSigned, parseInput, type Trust } from './verify.js';

/** Who signed a floor: the root itself, or the release key with its certificate. */
export type FloorSigner = 'root' | 'release';

/** A floor with the one who signed it: keep this, not the bare body, as the held floor. */
export interface HeldFloor {
  floor: FloorBody;
  signedBy: FloorSigner;
}

/**
 * Takes a release floor (4.5, 7.2), signed by the root itself or by the release key with its
 * certificate. Like revocation lists it is numbered and a lower number is refused. A new floor
 * may not allow what the held one forbids: its `minSequence` cannot go down and it must keep
 * every withdrawn release that is still above its minimum. So an old floor cannot bring back a
 * release.
 *
 * The root is the authority over the release key, so a floor signed by the root replaces one
 * the release key signed whatever its number or contents: that is how a leaked or mistaken
 * release key's floor (even one that forbids every release) is repaired. A floor signed by the
 * release key never replaces a root-signed one on those terms.
 *
 * This form takes the held floor as a bare body and treats it as root-signed (the strict case);
 * `acceptHeldFloor` keeps who signed it.
 */
export function acceptFloor(
  input: unknown,
  trust: Trust,
  now: Date,
  held?: FloorBody | null,
): Checked<FloorBody> {
  const result = acceptHeldFloor(
    input,
    trust,
    now,
    held ? { floor: held, signedBy: 'root' } : null,
  );
  return result.ok ? accept(result.value.floor) : result;
}

/** As `acceptFloor`, keeping who signed the floor, so a root floor can repair a release floor. */
export function acceptHeldFloor(
  input: unknown,
  trust: Trust,
  now: Date,
  held?: HeldFloor | null,
): Checked<HeldFloor> {
  const read = parseInput(input);
  if (!read.ok) return read;
  let floor: FloorBody;
  let signedBy: FloorSigner;
  if (hasCertificate(read.value)) {
    const opened = openSigned(labels.floor, 'release', floorBody, read.value, trust);
    if (!opened.ok) return opened;
    const dates = checkKeyDates(opened.value.certificate, now.getTime());
    if (!dates.ok) return dates;
    floor = opened.value.body;
    signedBy = 'release';
  } else {
    const opened = openRootSigned(labels.floor, floorBody, read.value, trust);
    if (!opened.ok) return opened;
    floor = opened.value;
    signedBy = 'root';
  }
  if (held && !(signedBy === 'root' && held.signedBy === 'release')) {
    const old = held.floor;
    if (floor.number < old.number) {
      return refuse('lower-number', `floor ${floor.number} is below the held floor ${old.number}`);
    }
    if (floor.number === old.number && canonicalize(floor) !== canonicalize(old)) {
      return refuse('conflicting-number', `floor ${old.number} is held with other contents`);
    }
    if (floor.minSequence < old.minSequence) {
      return refuse('floor-lowered', 'the new floor allows releases the held floor forbids');
    }
    const dropped = old.withdrawn.filter(
      (sequence) => sequence >= floor.minSequence && !floor.withdrawn.includes(sequence),
    );
    if (dropped.length > 0) {
      return refuse(
        'floor-lowered',
        `the new floor brings back withdrawn releases ${dropped.join(', ')}`,
      );
    }
  }
  // The same floor again, from the release key, stays the root's.
  const same = held?.signedBy === 'root' && canonicalize(held.floor) === canonicalize(floor);
  return accept({ floor, signedBy: same ? 'root' : signedBy });
}

/** Is a release with this sequence number allowed by the floor? */
export function checkFloor(floor: FloorBody | null | undefined, sequence: number): Checked<true> {
  if (!floor) return accept(true);
  if (sequence < floor.minSequence) {
    return refuse('below-floor', `release ${sequence} is below the floor ${floor.minSequence}`);
  }
  if (floor.withdrawn.includes(sequence)) {
    return refuse('withdrawn', `release ${sequence} was withdrawn`);
  }
  return accept(true);
}

/**
 * Checks a signed release manifest: signed by a release key (certified for `release`, not
 * revoked, in its dates) and not below the floor. What the manifest holds beyond its version and
 * sequence number is checked by the update code (H5f).
 */
export function verifyRelease(
  input: unknown,
  options: { trust: Trust; now: Date; floor: FloorBody | null },
): Checked<ReleaseBody> {
  const opened = openSigned(labels.release, 'release', releaseBody, input, options.trust);
  if (!opened.ok) return opened;
  const dates = checkKeyDates(opened.value.certificate, options.now.getTime());
  if (!dates.ok) return dates;
  const floor = checkFloor(options.floor, opened.value.body.sequence);
  if (!floor.ok) return floor;
  return accept(opened.value.body);
}

function hasCertificate(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'certificate' in value;
}
