import { standardEvents, type ModuleContext } from '@mmorpg/sdk';

/**
 * Closes an account's game connections (a password reset, a deletion request, a device no longer
 * trusted, an account claimed). `deviceIds` limits it to those devices. A hub (W0s2) holds no game
 * connections: it says so with `account.disconnect`, which core passes to the game, which closes
 * them. Where the connections are here, they are closed here and nothing is sent.
 */
export function disconnectAccount(
  ctx: ModuleContext,
  accountId: number,
  reason: string,
  messageKey: string,
  deviceIds?: ReadonlySet<string>,
): void {
  for (const conn of ctx.connections.list()) {
    if (conn.session.accountId !== accountId) continue;
    const d = conn.session.deviceId;
    if (deviceIds && !(d && deviceIds.has(d))) continue;
    conn.close(reason, messageKey);
  }
  if (ctx.serverMode === 'hub') {
    ctx.events.emit(standardEvents.accountDisconnect, {
      accountId,
      reason,
      messageKey,
      ...(deviceIds && { deviceIds: [...deviceIds] }),
    });
  }
}
