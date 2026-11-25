import pg from 'pg';

/**
 * The server settings saved in the settings screen (B4.2c). Some apply only when the server
 * starts (the tick rate, the proxies), so they are read before the server is built and
 * passed as `ServerOptions.saved`. Empty on a database the server has not set up yet.
 */
export async function readSavedConfig(config: {
  databaseUrl: string;
  gameId: number;
}): Promise<Record<string, unknown>> {
  const client = new pg.Client({ connectionString: config.databaseUrl });
  try {
    await client.connect();
    const result = await client.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM core_module_settings WHERE game_id = $1 AND module_id = 'core'",
      [config.gameId],
    );
    return result.rows[0]?.settings ?? {};
  } catch (err) {
    // No settings table yet: the first start creates it.
    if ((err as { code?: string }).code === '42P01') return {};
    throw err;
  } finally {
    await client.end().catch(() => undefined);
  }
}
