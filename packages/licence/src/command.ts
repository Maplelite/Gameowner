import { labels } from './labels.js';
import { sameText } from './keys.js';
import { accept, refuse, type Checked } from './result.js';
import { commandBody, time, type CommandBody } from './schema.js';
import { checkKeyDates, openSigned, type Trust } from './verify.js';

/** The agent's clock may differ from the hub's by this much either way (2.3). */
export const commandSkewMs = 30 * 1000;

/**
 * A command lives at most this long (`expiresAt - issuedAt`). Without a cap a broken-into API
 * could have destructive commands signed within the hourly limit, keep them and send them all
 * at once much later; the agent would also have to remember their ids for as long.
 */
export const maxCommandMs = 10 * 60 * 1000;

/**
 * Checks a command envelope (2.3): signed with a command key (certified by the root for the
 * purpose `command`, not revoked, in its dates), over `kc-command-1` and the canonical JSON; for
 * this machine and one of its installs; and now, by the agent's clock give or take 30 seconds,
 * is between `issuedAt` and `expiresAt` (which are at most 10 minutes apart). An install command names its install and a `machine.*` command names none.
 *
 * What it leaves to the agent (H5c): that `id` was not seen before, that `cmd` is on the list
 * and `args` pass its schema, the local policy, and the address and floor checks on `args`.
 */
export function verifyCommand(
  input: unknown,
  options: { trust: Trust; now: Date; machine: string; installs: readonly string[] },
): Checked<CommandBody> {
  const opened = openSigned(labels.command, 'command', commandBody, input, options.trust);
  if (!opened.ok) return opened;
  const { body, certificate } = opened.value;
  if (!sameText(body.machine, options.machine)) {
    return refuse('wrong-machine', 'the command is for another machine');
  }
  const machineWide = body.cmd.startsWith('machine.');
  if (machineWide && body.install !== undefined) {
    return refuse('malformed', 'a machine command names no install');
  }
  if (!machineWide && body.install === undefined) {
    return refuse('malformed', 'an install command must name its install');
  }
  if (body.install !== undefined && !options.installs.includes(body.install)) {
    return refuse('wrong-install', 'the command is for an install that is not on this machine');
  }
  const issuedAt = time(body.issuedAt);
  const expiresAt = time(body.expiresAt);
  if (expiresAt <= issuedAt) return refuse('malformed', 'the command ends before it starts');
  if (expiresAt - issuedAt > maxCommandMs) {
    return refuse('too-long', 'the command lasts over 10 minutes');
  }
  const now = options.now.getTime();
  if (now + commandSkewMs < issuedAt)
    return refuse('not-yet-valid', 'the command is from the future');
  if (now - commandSkewMs > expiresAt) return refuse('expired', 'the command has expired');
  const dates = checkKeyDates(certificate, now, commandSkewMs);
  if (!dates.ok) return dates;
  return accept(body);
}
