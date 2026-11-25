/**
 * The closed list of commands (hub.md 2.3). The signer signs nothing else: a new command needs
 * an agent release and a line here.
 */
export const commandList = [
  'machine.info',
  'machine.update-agent',
  'machine.rotate-key',
  'machine.drain',
  'machine.forget',
  'install.create',
  'install.start',
  'install.stop',
  'install.restart',
  'install.update',
  'install.rollback',
  'install.settings',
  'install.limits',
  'install.delete',
  'install.export',
  'install.move-out',
  'install.move-in',
  'backup.now',
  'backup.list',
  'backup.restore',
  'backup.verify',
  'game.announce',
  'game.players',
  'game.kick',
  'game.sign-out',
  'game.maintenance',
  'game.logs',
  'domain.add',
  'domain.remove',
  'licence.deliver',
  'licence.revoke',
] as const;

export type CommandName = (typeof commandList)[number];

/** Destructive commands, capped per hour for the fleet and per customer (5.5). `install.delete` counts when it purges. */
const alwaysDestructive = new Set<string>([
  'machine.forget',
  'backup.restore',
  'install.move-out',
  'install.export',
  'licence.revoke',
]);

/** A purge is any `purge` argument that is not plainly off, so `"true"` or `1` cannot slip by. */
export function isPurge(cmd: string, args: Record<string, unknown>): boolean {
  return cmd === 'install.delete' && args.purge !== undefined && args.purge !== false;
}

export function isDestructive(cmd: string, args: Record<string, unknown>): boolean {
  return alwaysDestructive.has(cmd) || isPurge(cmd, args);
}

/** The retention job's purge at the end of a kept time: automatic, capped, no person asks. */
export const retentionActor = 'system:retention';

export function isAutomaticPurge(
  cmd: string,
  args: Record<string, unknown>,
  actor: string,
): boolean {
  return isPurge(cmd, args) && actor === retentionActor && args.purge === true;
}
