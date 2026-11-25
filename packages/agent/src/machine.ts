import { statfsSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';

/** What this machine has (K2): memory, cores and the disk the games live on. The capacity guard reads it. */
export interface MachineFacts {
  memoryMb: number;
  cpus: number;
  diskGb: number;
  diskFreeGb: number;
}

const round = (n: number): number => Math.round(n * 1000) / 1000;

/** The machine as it is now; `dir` is on the disk the games are kept on. An unreadable disk reads as zero. */
export function machineFacts(dir: string): MachineFacts {
  let diskGb = 0;
  let diskFreeGb = 0;
  try {
    const s = statfsSync(dir);
    diskGb = (Number(s.blocks) * Number(s.bsize)) / 1024 ** 3;
    diskFreeGb = (Number(s.bavail) * Number(s.bsize)) / 1024 ** 3;
  } catch {
    // Left at zero: the hub then refuses every game for disk, the safe side.
  }
  return {
    memoryMb: Math.round(totalmem() / 1024 ** 2),
    cpus: cpus().length,
    diskGb: round(diskGb),
    diskFreeGb: round(diskFreeGb),
  };
}
