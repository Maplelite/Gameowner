import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeRelease, osRelease, runInstall, scratch, SCRIPT } from './support.js';

/**
 * tools/vps/install.sh (B1), run from a scratch root (`--root`): every file it writes lands under
 * the folder, and the things that need a real machine (apt, useradd, ufw, systemctl) are written to
 * a log of actions instead of being run.
 */
const FLAGS = ['--domain', 'pocketms.com', '--email', 'owner@example.com'];
const APP = 'var/lib/kichicreator';
const ACTIONS = 'var/log/kichicreator-install-actions.log';

function install(extra: string[] = [], release = fakeRelease(), root = scratch()) {
  const run = runInstall([...FLAGS, '--root', root, '--release-url', release.url, ...extra]);
  return { run, root, release };
}
const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');
function tree(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tree(join(dir, e.name), base) : [join(dir, e.name).slice(base.length + 1)],
  );
}

describe('the checks before anything is done', () => {
  it('stops on a system that is not Ubuntu 24.04, with a plain sentence and nothing written', () => {
    for (const text of ['ID=debian\nVERSION_ID="12"\n', 'ID=ubuntu\nVERSION_ID="22.04"\n']) {
      const root = scratch();
      const run = runInstall([...FLAGS, '--root', root], { KICHI_OS_RELEASE: osRelease(text) });
      expect(run.status).not.toBe(0);
      expect(run.err).toMatch(/Ubuntu 24\.04/);
      expect(tree(root)).toEqual([]);
    }
  });

  it('stops on a machine that is not x86-64', () => {
    const root = scratch();
    const run = runInstall([...FLAGS, '--root', root], { KICHI_ARCH: 'aarch64' });
    expect(run.status).not.toBe(0);
    expect(run.err).toMatch(/x86-64/);
    expect(tree(root)).toEqual([]);
  });

  it('asks for the domain and the email, and refuses both when they are missing or wrong', () => {
    const root = scratch();
    expect(runInstall(['--root', root, '--email', 'a@b.co']).err).toMatch(/domain/i);
    expect(runInstall(['--root', root, '--domain', 'pocketms.com']).err).toMatch(/email/i);
    expect(
      runInstall(['--root', root, '--domain', 'not a domain', '--email', 'a@b.co']).err,
    ).toMatch(/domain/i);
    expect(runInstall(['--root', root, '--domain', 'pocketms.com', '--email', 'nope']).err).toMatch(
      /email/i,
    );
    expect(tree(root)).toEqual([]);
  });

  it('asks the two questions when it is given them on its input', () => {
    const release = fakeRelease();
    const root = scratch();
    const run = runInstall(
      ['--root', root, '--release-url', release.url],
      {},
      'pocketms.com\nowner@example.com\n',
    );
    expect(run.status).toBe(0);
    expect(read(root, 'etc/caddy/Caddyfile')).toContain('pocketms.com');
  });
});

describe('the download is checked before anything is installed', () => {
  it('a wrong checksum stops it: no program, no user, no service, no Caddyfile', () => {
    const { run, root } = install([], fakeRelease({ wrongSum: true }));
    expect(run.status).not.toBe(0);
    expect(run.err).toMatch(/does not match/);
    expect(existsSync(join(root, APP))).toBe(false);
    expect(existsSync(join(root, 'etc'))).toBe(false);
    expect(existsSync(join(root, ACTIONS))).toBe(false);
  });

  it('a release with no checksum file is refused the same way', () => {
    const { run, root } = install([], fakeRelease({ noSums: true }));
    expect(run.status).not.toBe(0);
    expect(run.err).toMatch(/SHA256SUMS/);
    expect(existsSync(join(root, APP))).toBe(false);
  });
});

describe('what a full run writes', () => {
  const { run, root } = install();
  const actions = () => read(root, ACTIONS);

  it('succeeds and says where to sign in', () => {
    expect(run.status, run.err + run.out).toBe(0);
    expect(run.out).toContain('https://pocketms.com');
  });

  it('puts the program in the fixed folder, owned by the app user, closed to others (700)', () => {
    expect(existsSync(join(root, APP, 'kichicreator-server'))).toBe(true);
    expect(existsSync(join(root, APP, 'app', 'release.json'))).toBe(true);
    expect(statSync(join(root, APP)).mode & 0o777).toBe(0o700);
    expect(statSync(join(root, APP, 'kichicreator-server')).mode & 0o100).toBeTruthy();
    expect(actions()).toContain('useradd --system');
    expect(actions()).toContain('chown -R kichicreator:kichicreator /var/lib/kichicreator');
  });

  it('writes the first settings through the app: email, https address, website, players port', () => {
    const args = read(root, `${APP}/launcher-args.log`);
    expect(args).toContain('--settings-only');
    expect(args).toContain('--set staffEmail=owner@example.com');
    expect(args).toContain('--set publicUrl=https://pocketms.com');
    expect(args).toContain('--set website=true');
    expect(args).toContain('--set gamePort=3000');
    expect(args).toContain('--set tunnel=true');
  });

  it('writes the systemd service: boot start, restart, journal, hardening, data writable', () => {
    const unit = read(root, 'etc/systemd/system/kichicreator.service');
    expect(unit).toContain('User=kichicreator');
    expect(unit).toContain(
      'ExecStart=/var/lib/kichicreator/kichicreator-server --no-open --launch --panel-port 7778',
    );
    // Only the launcher is signalled on stop, so the manager saves the game before it stops the database.
    expect(unit).toContain('KillMode=mixed');
    expect(unit).toContain('Restart=on-failure');
    expect(unit).toContain('WantedBy=multi-user.target');
    for (const line of [
      'NoNewPrivileges=true',
      'ProtectSystem=strict',
      'PrivateTmp=true',
      'ReadWritePaths=/var/lib/kichicreator',
    ]) {
      expect(unit).toContain(line);
    }
    expect(unit).not.toMatch(/StandardOutput=(file|append)/);
    expect(actions()).toContain('systemctl enable kichicreator');
    expect(actions()).toContain('systemctl start kichicreator');
  });

  it('opens only SSH, 80 and 443, and the control panel and game ports stay closed', () => {
    const rules = actions()
      .split('\n')
      .filter((l) => l.includes('ufw'));
    expect(rules).toContain('ran: ufw default deny incoming');
    expect(rules).toContain('ran: ufw allow 22/tcp');
    expect(rules).toContain('ran: ufw allow 80/tcp');
    expect(rules).toContain('ran: ufw allow 443');
    expect(rules).toContain('ran: ufw --force enable');
    expect(rules.filter((l) => l.startsWith('ran: ufw allow ')).length).toBe(3);
    expect(actions()).not.toMatch(/allow (3000|7777)/);
  });

  it('turns on unattended security upgrades', () => {
    const conf = read(root, 'etc/apt/apt.conf.d/20auto-upgrades');
    expect(conf).toContain('APT::Periodic::Update-Package-Lists "1";');
    expect(conf).toContain('APT::Periodic::Unattended-Upgrade "1";');
    expect(actions()).toContain('apt-get install -y unattended-upgrades');
  });

  it('installs Caddy from its signed apt repository', () => {
    const list = read(root, 'etc/apt/sources.list.d/caddy-stable.list');
    expect(list).toContain('signed-by=/usr/share/keyrings/caddy-stable-archive-keyring.gpg');
    expect(list).toContain('https://dl.cloudsmith.io/public/caddy/stable/deb/debian');
    expect(actions()).toContain('apt-get install -y caddy');
  });

  it('has a Caddyfile for the domain with www sent to it, automatic https and the hold settings', () => {
    const file = read(root, 'etc/caddy/Caddyfile');
    expect(file).toContain('email owner@example.com');
    expect(file).toMatch(/^pocketms\.com \{/m);
    expect(file).toMatch(
      /^www\.pocketms\.com \{\s*redir https:\/\/pocketms\.com\{uri\} permanent/m,
    );
    expect(file).toContain('reverse_proxy 127.0.0.1:3000');
    expect(file).toContain('lb_try_duration 60s');
    expect(file).toMatch(/lb_try_interval \d+ms/);
    expect(file).toContain('handle_errors');
    expect(file).toContain('http-equiv="refresh"');
    // Automatic https only; the one http address is the website's copy, on this machine only.
    expect(file.replaceAll('http://127.0.0.1:3990', '')).not.toMatch(/http:\/\//);
    expect(actions()).toContain('caddy validate');
  });
});

describe('a dry run', () => {
  it('prints every step and changes nothing, not even the scratch root', () => {
    const root = scratch();
    const release = fakeRelease();
    const run = runInstall([
      ...FLAGS,
      '--root',
      root,
      '--release-url',
      'file:///nowhere',
      '--dry-run',
    ]);
    expect(run.status, run.err).toBe(0);
    for (const step of [
      'Check the system',
      'Download the newest KichiCreator Server',
      'Check the download against SHA256SUMS.txt',
      'Make the app user',
      'Install the program',
      'Write the first settings',
      'Install Caddy',
      'Write the Caddyfile',
      'Set up the firewall',
      'Turn on security upgrades',
      'Install the service',
      'Start the game',
    ]) {
      expect(run.out, step).toContain(step);
    }
    expect(run.out).toMatch(/would/);
    expect(tree(root)).toEqual([]);
    expect(release.dir).toBeTruthy();
  });
});

describe('running it twice', () => {
  it('the second run changes nothing that is already right', () => {
    const first = install();
    const files = (root: string) =>
      tree(root)
        .filter((f) => !f.endsWith('.log'))
        .map((f) => [f, statSync(join(root, f)).mtimeMs]);
    const before = files(first.root);
    const second = runInstall([...FLAGS, '--root', first.root, '--release-url', first.release.url]);
    expect(second.status, second.err).toBe(0);
    expect(second.out).toContain('Nothing changed');
    expect(second.out).not.toMatch(/^changed:/m);
    expect(files(first.root)).toEqual(before);
    const later = read(first.root, ACTIONS).split('--- run')[2] ?? '';
    expect(later).not.toMatch(/restart|useradd|apt-get install|ufw --force/);
  });

  it('repairs a changed unit and a deleted Caddyfile, and only those', () => {
    const first = install();
    const unit = join(first.root, 'etc/systemd/system/kichicreator.service');
    writeFileSync(unit, '[Service]\nExecStart=/bin/false\n');
    rmSync(join(first.root, 'etc/caddy/Caddyfile'));
    const again = runInstall([...FLAGS, '--root', first.root, '--release-url', first.release.url]);
    expect(again.status, again.err).toBe(0);
    const changed = again.out.split('\n').filter((l) => l.startsWith('changed:'));
    expect(changed.map((l) => l.replace(first.root, ''))).toEqual([
      'changed: /etc/caddy/Caddyfile',
      'changed: /etc/systemd/system/kichicreator.service',
    ]);
    expect(readFileSync(unit, 'utf8')).toContain('Restart=on-failure');
    const log = read(first.root, ACTIONS).split('--- run')[2] ?? '';
    expect(log).toContain('caddy validate');
    expect(log).toContain('systemctl reload caddy');
    expect(log).toContain('systemctl restart kichicreator');
  });

  it('a new domain on the second run changes the Caddyfile and the address setting', () => {
    const first = install();
    const again = runInstall([
      '--domain',
      'example.org',
      '--email',
      'owner@example.com',
      '--root',
      first.root,
      '--release-url',
      first.release.url,
    ]);
    expect(again.status, again.err).toBe(0);
    expect(read(first.root, 'etc/caddy/Caddyfile')).toContain('example.org');
    expect(read(first.root, `${APP}/launcher-args.log`)).toContain('publicUrl=https://example.org');
  });
});

describe('one game, no hub (owner, 14 November)', () => {
  it('refuses --hub with a plain sentence and changes nothing', () => {
    const release = fakeRelease();
    const root = scratch();
    const run = runInstall([...FLAGS, '--hub', '--root', root, '--release-url', release.url]);
    expect(run.status).not.toBe(0);
    expect(run.err).toMatch(/Kichi hub install is not on this version/);
    expect(existsSync(join(root, 'etc/caddy/Caddyfile'))).toBe(false);
  });

  it('stops on a machine still set up as the hub, with the way on, and changes nothing', () => {
    const first = install();
    const unit = join(first.root, 'etc/systemd/system/kichicreator.service');
    const hubUnit = read(first.root, 'etc/systemd/system/kichicreator.service').replace(
      '--panel-port 7778',
      '--panel-port 7778 --hub --domain pocketms.com',
    );
    writeFileSync(unit, hubUnit);
    const caddy = read(first.root, 'etc/caddy/Caddyfile');
    const again = runInstall([...FLAGS, '--root', first.root, '--release-url', first.release.url]);
    expect(again.status).not.toBe(0);
    expect(again.err).toMatch(/old Kichi hub install/);
    expect(again.err).toMatch(/From the hub to your own game/);
    expect(read(first.root, 'etc/systemd/system/kichicreator.service')).toBe(hubUnit);
    expect(read(first.root, 'etc/caddy/Caddyfile')).toBe(caddy);
  });
});

describe('the closing lines of a rerun (L16)', () => {
  it('a plain rerun of a game server says it runs as before and does not send the owner to sign up', () => {
    const first = install();
    expect(first.run.out).toMatch(/sign up with owner@example.com AT ONCE/);
    const again = runInstall([...FLAGS, '--root', first.root, '--release-url', first.release.url]);
    expect(again.out).toMatch(/Nothing changed/);
    // Nothing was updated, so it does not say so.
    expect(again.out).toMatch(/running as before/);
    expect(again.out).not.toMatch(/updated/);
    expect(again.out).not.toMatch(/sign up/i);
  });

  it('a reinstall says it is updated and running', () => {
    const first = install();
    const again = runInstall([
      ...FLAGS,
      '--reinstall',
      '--root',
      first.root,
      '--release-url',
      first.release.url,
    ]);
    expect(again.status, again.err).toBe(0);
    expect(again.out).toMatch(/updated and running/);
    expect(again.out).not.toMatch(/sign up/i);
  });
});

describe('what counts as already installed (L16 review)', () => {
  it('a rerun after a first run that stopped before the service keeps the sign-up instructions', () => {
    const first = install();
    // The first run stopped after the download: the program is there, the service was never written.
    rmSync(join(first.root, 'etc/systemd/system/kichicreator.service'));
    const again = runInstall([...FLAGS, '--root', first.root, '--release-url', first.release.url]);
    expect(again.status, again.err).toBe(0);
    expect(again.out).toMatch(/sign up with owner@example.com AT ONCE/);
    expect(again.out).not.toMatch(/updated and running/);
  });
});

describe('the fixes of the review', () => {
  const before = (log: string, a: string, b: string) => {
    expect(log).toContain(a);
    expect(log.indexOf(a)).toBeLessThan(log.indexOf(b));
  };

  it('updates the package lists before it installs anything (a fresh image has none)', () => {
    const { root } = install();
    const log = read(root, ACTIONS);
    before(log, 'apt-get update', 'apt-get install');
  });

  it('validates the new Caddyfile before it takes the place of the old one', () => {
    const { root } = install();
    expect(read(root, ACTIONS)).toContain('caddy validate --config /etc/caddy/Caddyfile.candidate');
    expect(existsSync(join(root, 'etc/caddy/Caddyfile.candidate'))).toBe(false);
  });

  it('checks the Caddyfile on every run but reloads Caddy only when it changed (a reload drops players)', () => {
    const { root, release } = install();
    const second = runInstall([...FLAGS, '--root', root, '--release-url', release.url]);
    expect(second.status, second.err).toBe(0);
    const runs = read(root, ACTIONS).split('--- run');
    const last = runs[runs.length - 1] ?? '';
    expect(last).toContain('caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile');
    expect(last).not.toContain('systemctl reload caddy');
  });

  it('reloads Caddy when the Caddyfile did change (a new email)', () => {
    const { root, release } = install();
    const flags = ['--domain', 'pocketms.com', '--email', 'other@example.com'];
    const second = runInstall([...flags, '--root', root, '--release-url', release.url]);
    expect(second.status, second.err).toBe(0);
    const runs = read(root, ACTIONS).split('--- run');
    expect(runs[runs.length - 1]).toContain('systemctl reload caddy');
  });

  it('waits for the apt lock of the first-boot job instead of failing (real path of sys)', () => {
    expect(readFileSync(SCRIPT, 'utf8')).toContain('apt-get -o DPkg::Lock::Timeout=300 "$@"');
  });

  it('updates the package lists directly before installing unzip when unzip is missing', () => {
    const root = scratch();
    const release = fakeRelease();
    const run = runInstall([...FLAGS, '--root', root, '--release-url', release.url], {
      KICHI_NO_UNZIP: '1',
    });
    expect(run.status, run.err).toBe(0);
    expect(read(root, ACTIONS)).toContain('ran: apt-get update\nran: apt-get install -y unzip\n');
  });

  it('keeps the port sshd listens on open when the session does not say', () => {
    const r2 = scratch();
    const run = runInstall([...FLAGS, '--root', r2, '--release-url', fakeRelease().url], {
      KICHI_SSHD_T: 'port 2222\nlistenaddress 0.0.0.0\n',
    });
    expect(run.status, run.err).toBe(0);
    expect(read(r2, ACTIONS)).toContain('ufw allow 2222/tcp');
  });

  it('--help prints the options when piped, and an option with no value says so', () => {
    const help = spawnSync('bash', ['-s', '--', '--help'], {
      input: readFileSync(SCRIPT, 'utf8'),
      encoding: 'utf8',
    });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('--domain');
    expect(help.stderr).toBe('');
    const r = runInstall(['--domain', 'pocketms.com', '--email']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/--email needs a value/);
  });

  it("shows the app's own reason when the first settings cannot be saved", () => {
    const release = fakeRelease({ settingsFail: true });
    const run = runInstall([...FLAGS, '--root', scratch(), '--release-url', release.url]);
    expect(run.status).not.toBe(0);
    expect(run.out + run.err).toContain('refused value for test');
  });

  it('is one function called on the last line, so a cut-off download runs nothing', () => {
    const text = readFileSync(SCRIPT, 'utf8').trimEnd().split('\n');
    expect(text[text.length - 1]).toBe('main "$@"');
    const cut = text.slice(0, -1).join('\n'); // the download stopped before the last line
    const root = scratch();
    const r = spawnSync('bash', ['-s', '--', ...FLAGS, '--root', root], {
      input: cut,
      encoding: 'utf8',
    });
    expect(existsSync(join(root, 'var'))).toBe(false);
    expect(r.stdout).not.toContain('==>');
  });

  it('stops the running service before it replaces the program folders (--reinstall)', () => {
    const first = install();
    // Pretend it is running, as the scratch log is what the script reads.
    const again = runInstall([
      ...FLAGS,
      '--root',
      first.root,
      '--release-url',
      first.release.url,
      '--reinstall',
    ]);
    expect(again.status, again.err).toBe(0);
    const runs = read(first.root, ACTIONS).split('--- run');
    const last = runs[runs.length - 1] ?? '';
    before(last, 'systemctl stop kichicreator', 'systemctl restart kichicreator');
  });

  it('says to sign up at once and to set up two-step sign-in', () => {
    const { run } = install();
    expect(run.out).toMatch(/AT ONCE/);
    expect(run.out).toContain('Set up two-step sign-in');
  });
});

describe('the script itself', () => {
  it('passes shellcheck (when shellcheck is installed)', () => {
    const found = spawnSync('shellcheck', ['--version']);
    if (found.status !== 0) return; // not installed here; CI and the report say so
    const r = spawnSync('shellcheck', ['-x', SCRIPT], { encoding: 'utf8' });
    expect(r.stdout + r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('is valid bash', () => {
    expect(spawnSync('bash', ['-n', SCRIPT]).status).toBe(0);
  });
});

/**
 * Caddy itself could not be run here (see the report), so the Caddyfile is read by a small parser
 * that follows Caddy's rules for blocks, backtick strings and heredocs: every block closes, the
 * two sites are there, and the hold settings sit where Caddy reads them.
 */
interface Block {
  head: string;
  lines: string[];
  children: Block[];
}
function parseCaddyfile(text: string): Block {
  const root: Block = { head: '', lines: [], children: [] };
  const stack = [root];
  let heredoc: string | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const top = stack[stack.length - 1]!;
    if (heredoc !== null) {
      if (line.startsWith(`${heredoc} `) || line === heredoc) heredoc = null;
      continue;
    }
    const mark = /<<([A-Z]+)$/.exec(line);
    if (mark) heredoc = mark[1]!;
    if (line === '' || line.startsWith('#')) continue;
    const plain = line.replace(/`[^`]*`/g, '``').replace(/"[^"]*"/g, '""');
    if (plain.endsWith('{')) {
      const child: Block = { head: line.slice(0, -1).trim(), lines: [], children: [] };
      top.children.push(child);
      stack.push(child);
    } else if (plain === '}') {
      if (stack.length === 1) throw new Error('a } with no { before it');
      stack.pop();
    } else {
      top.lines.push(line);
    }
  }
  if (heredoc !== null) throw new Error('a heredoc that never ends');
  if (stack.length !== 1) throw new Error('a { that is never closed');
  return root;
}

describe('the Caddyfile, parsed', () => {
  const { root } = install();
  const tree = parseCaddyfile(read(root, 'etc/caddy/Caddyfile'));
  const site = tree.children.find((b) => b.head === 'pocketms.com')!;

  it('has the global options, the site and www, every block closed', () => {
    expect(tree.children.map((b) => b.head)).toEqual([
      '',
      'pocketms.com',
      'www.pocketms.com',
      'http://127.0.0.1:3990',
    ]);
    expect(tree.children[0]!.lines).toEqual(['email owner@example.com']);
    expect(tree.children[2]!.lines).toEqual(['redir https://pocketms.com{uri} permanent']);
  });

  it('holds a request for up to a minute while the app port is closed', () => {
    const rest = site.children.find((b) => b.head === 'handle')!;
    const proxy = rest.children.find((b) => b.head === 'reverse_proxy 127.0.0.1:3000')!;
    expect(proxy).toBeTruthy();
    const seconds = Number(/^lb_try_duration (\d+)s$/.exec(proxy.lines[0]!)?.[1]);
    const interval = Number(/^lb_try_interval (\d+)ms$/.exec(proxy.lines[1]!)?.[1]);
    expect(seconds).toBeGreaterThanOrEqual(30);
    expect(seconds).toBeLessThanOrEqual(120);
    expect(interval).toBeGreaterThanOrEqual(100);
    expect(interval).toBeLessThanOrEqual(1000);
  });

  it('answers the website pages from the copy at once while the app is away (OG6)', () => {
    const matcher = site.lines.find((l) => l.startsWith('@site path '))!;
    for (const p of ['/', '/index.html', '/site/web/*', '/api/site/info', '/api/accounts/me']) {
      expect(matcher.split(' ')).toContain(p);
    }
    const pages = site.children.find((b) => b.head === 'handle @site')!;
    const proxy = pages.children.find(
      (b) => b.head === 'reverse_proxy 127.0.0.1:3000 127.0.0.1:3990',
    )!;
    expect(proxy.lines).toContain('lb_policy first');
    expect(
      Number(
        /^lb_try_duration (\d+)s$/.exec(
          proxy.lines.find((l) => l.startsWith('lb_try_duration'))!,
        )?.[1],
      ),
    ).toBeLessThanOrEqual(3);
    const copy = tree.children.find((b) => b.head === 'http://127.0.0.1:3990')!;
    expect(copy.lines).toEqual(
      expect.arrayContaining([
        'bind 127.0.0.1',
        'root * /var/lib/kichicreator-site/live',
        'rewrite /api/site/info /info.json',
        'file_server',
      ]),
    );
    const unit = read(root, 'etc/systemd/system/kichicreator.service');
    expect(unit).toContain('Environment=KICHI_SITE_MIRROR=/var/lib/kichicreator-site');
    // Caddy in front: the players' own addresses (security audit, 19 November).
    expect(unit).toContain('Environment=TRUST_PROXY=1');
    expect(unit).toContain('ReadWritePaths=/var/lib/kichicreator /var/lib/kichicreator-site');
  });

  it('answers a restart that outlasts the hold with a page that refreshes itself, not an error page', () => {
    const errors = site.children.find((b) => b.head === 'handle_errors')!;
    expect(errors.lines[0]).toContain('{err.status_code} in [502, 503, 504]');
    const handle = errors.children.find((b) => b.head === 'handle @restarting')!;
    expect(handle.lines.some((l) => l.startsWith('respond <<HTML'))).toBe(true);
    expect(handle.lines).toContain('header Retry-After "5"');
    expect(handle.lines).toContain('header Cache-Control "no-store"');
    const file = read(root, 'etc/caddy/Caddyfile');
    expect(file).toMatch(/\n\t+HTML 503\n/);
    // No braces inside the page: Caddy would read them as placeholders.
    const page = file.slice(file.indexOf('<<HTML'), file.indexOf('HTML 503'));
    expect(page).not.toMatch(/[{}]/);
  });
});

describe('the release workflow', () => {
  it('publishes install.sh with every release, to both repositories', () => {
    const flow = readFileSync(
      join(import.meta.dirname, '../../.github/workflows/server-app-release.yml'),
      'utf8',
    );
    expect(flow).toContain('cp tools/vps/install.sh release-files/install.sh');
    // One file list in each publish step: this repository and the public one.
    expect(flow.match(/^ {12}install\.sh$/gm)).toHaveLength(2);
    expect(flow.match(/gh release create "\$TAG" "\$\{FILES\[@\]\}"/g)).toHaveLength(2);
  });
  it('can run again under the same name, and copes with an empty public repository (server-2026.11.13 met "Repository is empty")', () => {
    const flow = readFileSync(
      join(import.meta.dirname, '../../.github/workflows/server-app-release.yml'),
      'utf8',
    );
    // An empty public repository gets a README first, as ticking "Add a README" would.
    expect(flow).toContain('gh api "repos/$RELEASES_REPO/commits?per_page=1"');
    expect(flow).toContain('gh api -X PUT "repos/$RELEASES_REPO/contents/README.md"');
    // A draft left by a failed run is removed; a release already there gets this run's files.
    expect(flow).toContain('gh release delete "$TAG" --repo "$RELEASES_REPO" --yes');
    expect(
      flow.match(/gh release upload "\$TAG" "\$\{FILES\[@\]\}" --repo "\$[A-Z_]+" --clobber/g),
    ).toHaveLength(2);
  });

  describe('the two publish steps, run against a stand-in gh', () => {
    const FLOW = readFileSync(
      join(import.meta.dirname, '../../.github/workflows/server-app-release.yml'),
      'utf8',
    );
    /** The `run: |` block of the step with this name, as GitHub runs it. */
    function stepScript(name: string): string {
      const lines = FLOW.split('\n');
      const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
      const run = lines.findIndex((l, i) => i > at && l.trim() === 'run: |');
      expect(at, name).toBeGreaterThan(-1);
      const body: string[] = [];
      for (const l of lines.slice(run + 1)) {
        if (l.trim() !== '' && !l.startsWith(' '.repeat(10))) break;
        body.push(l.slice(10));
      }
      return body.join('\n');
    }
    // A stand-in for gh that keeps each repository's release state in files and logs its calls.
    // "create" in the public repository fails while it has no commit, as GitHub did.
    const FAKE_GH = `#!/bin/bash
echo "gh $*" >> "$GH_LOG"
repo=""; a=("$@")
for ((i = 0; i < \${#a[@]}; i++)); do [ "\${a[i]}" = --repo ] && repo="\${a[i+1]}"; done
file="$GH_STATE/\${repo//\\//_}"
state=$(cat "$file" 2>/dev/null || echo none)
if [ "$1" = api ]; then
  if [ "$2" = -X ]; then touch "$GH_STATE/has-commit"; exit 0; fi
  [ -f "$GH_STATE/has-commit" ]; exit $?
fi
case "$2" in
  view)
    [ "$state" = none ] && exit 1
    case " $* " in *" --json isDraft "*) [ "$state" = draft ] && echo true || echo false ;; esac
    exit 0 ;;
  delete) echo none > "$file" ;;
  create)
    if [ "$repo" = "$RELEASES_REPO" ] && [ ! -f "$GH_STATE/has-commit" ]; then
      echo "Repository is empty." >&2; exit 1
    fi
    echo published > "$file" ;;
  upload | edit) [ "$state" = none ] && exit 1 ;;
  *) exit 2 ;;
esac
exit 0
`;
    const HERE = 'Maplelite/mmorpgmaker';
    const PUBLIC = 'maplelite/kichicreator-releases';
    function publish(opts: {
      here: 'none' | 'published';
      pub: 'none' | 'draft' | 'published';
      empty: boolean;
      token?: string;
      edit?: (script: string) => string;
    }) {
      const dir = scratch();
      const bin = join(dir, 'bin');
      const state = join(dir, 'state');
      const files = join(dir, 'release-files');
      for (const d of [bin, state, files]) mkdirSync(d);
      writeFileSync(join(bin, 'gh'), FAKE_GH);
      chmodSync(join(bin, 'gh'), 0o755);
      for (const f of ['kichicreator-server-linux-x64.zip', 'SHA256SUMS.txt', 'install.sh'])
        writeFileSync(join(files, f), f);
      writeFileSync(join(files, 'release-notes.md'), 'notes');
      writeFileSync(join(state, HERE.replace('/', '_')), opts.here);
      writeFileSync(join(state, PUBLIC.replace('/', '_')), opts.pub);
      if (!opts.empty) writeFileSync(join(state, 'has-commit'), '');
      const log = join(dir, 'gh.log');
      writeFileSync(log, '');
      const env = {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        GH_LOG: log,
        GH_STATE: state,
        TAG: 'server-2026.11.13',
        GITHUB_REPOSITORY: HERE,
        GITHUB_SHA: 'abc123',
        RELEASES_REPO: PUBLIC,
      };
      const steps = [
        { name: 'Publish the release here', token: 'github-token' },
        {
          name: 'Publish the same release to the public releases repository',
          token: opts.token ?? 'releases-token',
          edit: opts.edit,
        },
      ].map((s: { name: string; token: string; edit?: (script: string) => string }) =>
        spawnSync('bash', ['-e', '-c', (s.edit ?? ((x: string) => x))(stepScript(s.name))], {
          cwd: dir,
          env: { ...env, GH_TOKEN: s.token },
          encoding: 'utf8',
        }),
      );
      const calls = readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .filter((l) => !/ (view|api repos\/\S+\/commits)/.test(l));
      const final = (repo: string) =>
        readFileSync(join(state, repo.replace('/', '_')), 'utf8').trim();
      return { steps, calls, here: final(HERE), pub: final(PUBLIC) };
    }

    it('a first release: both repositories get it, and an empty public one gets a README first', () => {
      const r = publish({ here: 'none', pub: 'none', empty: true });
      for (const s of r.steps) expect(s.status, s.stdout + s.stderr).toBe(0);
      expect(r.calls).toEqual([
        expect.stringMatching(
          /^gh release create server-2026\.11\.13 kichicreator-server-linux-x64\.zip SHA256SUMS\.txt install\.sh --repo Maplelite\/mmorpgmaker --target abc123 /,
        ),
        expect.stringMatching(
          /^gh api -X PUT repos\/maplelite\/kichicreator-releases\/contents\/README\.md /,
        ),
        expect.stringMatching(
          /^gh release create server-2026\.11\.13 kichicreator-server-linux-x64\.zip SHA256SUMS\.txt install\.sh --repo maplelite\/kichicreator-releases /,
        ),
      ]);
      expect([r.here, r.pub]).toEqual(['published', 'published']);
    });

    it('server-2026.11.13 run again: here its files are replaced; the public draft left on an empty repository is removed and the release made', () => {
      const r = publish({ here: 'published', pub: 'draft', empty: true });
      for (const s of r.steps) expect(s.status, s.stdout + s.stderr).toBe(0);
      expect(r.calls).toEqual([
        'gh release upload server-2026.11.13 kichicreator-server-linux-x64.zip SHA256SUMS.txt install.sh --repo Maplelite/mmorpgmaker --clobber',
        'gh release edit server-2026.11.13 --repo Maplelite/mmorpgmaker --notes-file release-notes.md',
        expect.stringMatching(
          /^gh api -X PUT repos\/maplelite\/kichicreator-releases\/contents\/README\.md /,
        ),
        'gh release delete server-2026.11.13 --repo maplelite/kichicreator-releases --yes',
        expect.stringMatching(
          /^gh release create server-2026\.11\.13 .* --repo maplelite\/kichicreator-releases /,
        ),
      ]);
      expect([r.here, r.pub]).toEqual(['published', 'published']);
    });

    it('a release already published in both: files and notes replaced, nothing deleted, no README', () => {
      const r = publish({ here: 'published', pub: 'published', empty: false });
      for (const s of r.steps) expect(s.status, s.stdout + s.stderr).toBe(0);
      expect(r.calls).toEqual([
        'gh release upload server-2026.11.13 kichicreator-server-linux-x64.zip SHA256SUMS.txt install.sh --repo Maplelite/mmorpgmaker --clobber',
        'gh release edit server-2026.11.13 --repo Maplelite/mmorpgmaker --notes-file release-notes.md',
        'gh release upload server-2026.11.13 kichicreator-server-linux-x64.zip SHA256SUMS.txt install.sh --repo maplelite/kichicreator-releases --clobber',
        'gh release edit server-2026.11.13 --repo maplelite/kichicreator-releases --notes-file release-notes.md',
      ]);
    });

    it('with no RELEASES_TOKEN the public step says so and does nothing', () => {
      const r = publish({ here: 'none', pub: 'none', empty: true, token: '' });
      expect(r.steps[1]!.status).toBe(0);
      expect(r.steps[1]!.stdout).toContain('RELEASES_TOKEN is not set');
      expect(r.calls.filter((c) => c.includes(PUBLIC))).toEqual([]);
      expect(r.pub).toBe('none');
    });

    it('without the README part the public step fails on an empty repository, as the real run did', () => {
      const r = publish({
        here: 'none',
        pub: 'none',
        empty: true,
        edit: (script) => script.replace(/\nif ! gh api [\s\S]*?\nfi\n/, '\n'),
      });
      expect(r.steps[1]!.status).not.toBe(0);
      expect(r.steps[1]!.stderr).toContain('Repository is empty.');
    });
  });

  it('builds and publishes Linux only (owner, 12 November, about 10 pm PST: no Windows build once the server is on the VPS)', () => {
    const flow = readFileSync(
      join(import.meta.dirname, '../../.github/workflows/server-app-release.yml'),
      'utf8',
    );
    expect(flow).toContain('pnpm server-app:build -- --version "$TAG" --target linux-x64');
    expect(flow).not.toContain('win-x64');
    expect(flow.match(/^ {12}kichicreator-server-linux-x64\.zip$/gm)).toHaveLength(2);
  });
});

describe('the generated files against the real tools (run where they are installed; the CI job installs them)', () => {
  const has = (cmd: string) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
  it.skipIf(!has('caddy'))('caddy validate accepts the generated Caddyfile', () => {
    const { root } = install();
    const r = spawnSync(
      'caddy',
      ['validate', '--config', join(root, 'etc/caddy/Caddyfile'), '--adapter', 'caddyfile'],
      { encoding: 'utf8' },
    );
    expect(r.status, r.stderr).toBe(0);
  });
  it.skipIf(!has('systemd-analyze'))('systemd-analyze accepts the generated unit', () => {
    const { root } = install();
    const r = spawnSync(
      'systemd-analyze',
      ['verify', '--root', root, 'etc/systemd/system/kichicreator.service'],
      { encoding: 'utf8' },
    );
    expect(r.stderr).not.toMatch(/Unknown (key|section)|Invalid|bad setting/i);
  });
});
