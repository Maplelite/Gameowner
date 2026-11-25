import { execFile } from 'node:child_process';

/**
 * A user per install on Linux (hub design 8.1). When the agent runs as root (as a service), each
 * install's database and game run as an account of their own, so a game cannot read the agent's
 * files (its key, agent.json, the other installs' settings and backups) or another install's
 * database. Windows has no such split (the server app runs without administrator rights there);
 * a machine where the agent is not root has none either, and says so.
 */

export interface InstallUser {
  name: string;
  uid: number;
  gid: number;
}

/** Makes the account of an install (or finds it). Tests give their own. */
export interface UserProvider {
  ensure(installId: string): Promise<InstallUser>;
}

/** An install's id: lower case letters, digits and dashes, short enough for an account name. */
export const INSTALL_ID = /^[a-z0-9][a-z0-9-]{0,23}$/;

export function checkInstallId(id: string): string {
  if (!INSTALL_ID.test(id)) {
    throw new Error(
      `"${id}" is not a good install id: use lower case letters, digits and dashes, up to 24.`,
    );
  }
  return id;
}

export const userName = (installId: string) => `kc-${checkInstallId(installId)}`;

/** Whether this process can run programs as other accounts (root on Linux). */
export const canSwitchUsers = () => process.platform === 'linux' && process.getuid?.() === 0;

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} ${args.join(' ')}: ${stderr.trim() || err.message}`));
      else resolve(stdout.trim());
    });
  });
}

/** Accounts made with useradd: system accounts with no login, no shell and no home folder. */
export class LinuxUsers implements UserProvider {
  async ensure(installId: string): Promise<InstallUser> {
    const name = userName(installId);
    const find = async (): Promise<InstallUser | null> => {
      try {
        const [uid, gid] = await Promise.all([run('id', ['-u', name]), run('id', ['-g', name])]);
        return { name, uid: Number(uid), gid: Number(gid) };
      } catch {
        return null;
      }
    };
    const found = await find();
    if (found) return found;
    await run('useradd', [
      '--system',
      '--user-group',
      '--no-create-home',
      '--home-dir',
      '/nonexistent',
      '--shell',
      '/usr/sbin/nologin',
      name,
    ]);
    const made = await find();
    if (!made) throw new Error(`The account ${name} was made but cannot be found.`);
    return made;
  }
}

/** chown -R: the database folder passes from the account initdb ran as to the install's own. */
export function chownTree(path: string, owner: { uid: number; gid: number }): Promise<void> {
  return run('chown', ['-R', `${owner.uid}:${owner.gid}`, path]).then(() => undefined);
}
