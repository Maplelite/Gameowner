import type { Permissions } from '@mmorpg/sdk';

/**
 * Roles map to permissions in config, for example
 * { "gm": ["gm.*"], "designer": ["content.edit", "content.publish"] }.
 * '*' grants everything and 'prefix.*' grants a namespace.
 */
export class CorePermissions implements Permissions {
  constructor(private readonly roles: Record<string, string[]>) {}

  can(roles: readonly string[], permission: string): boolean {
    for (const role of roles) {
      for (const granted of this.roles[role] ?? []) {
        if (granted === '*' || granted === permission) return true;
        if (granted.endsWith('.*') && permission.startsWith(granted.slice(0, -1))) return true;
      }
    }
    return false;
  }
}
