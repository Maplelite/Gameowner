import { parentPort, workerData } from 'node:worker_threads';
import type { SheetJob } from './sheets.js';

/**
 * A worker of `writeSheets`: writes each batch of sheets it is sent and reports the bytes.
 * A worker does not get the caller's TypeScript loader, so it registers its own.
 */
const { register } = await import('tsx/esm/api');
register();
const { writeSheet } = await import('./sheets.js');

const { root } = workerData as { root: string };
parentPort!.on('message', async (jobs: SheetJob[]) => {
  try {
    let bytes = 0;
    for (const job of jobs) bytes += await writeSheet(root, job);
    parentPort!.postMessage({ bytes });
  } catch (err) {
    parentPort!.postMessage({ error: (err as Error).stack ?? String(err) });
  }
});
