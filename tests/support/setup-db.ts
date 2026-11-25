import { ensureDatabasesQuietly, LIVE_DATABASE_URL, TEST_DATABASE_URL } from './db.js';

// Runs at the start of every test file: this worker's databases exist (made once, then kept).
// Without a Postgres it does nothing, so files that use no database still run.
await ensureDatabasesQuietly([TEST_DATABASE_URL, LIVE_DATABASE_URL]);
