import { KEYS_CARD, KEYS_SCRIPT, KEYS_STYLE } from './keys-page.js';

/**
 * The control panel's page (H1): one self-contained HTML document, no libraries, in the
 * editor's look (the tokens of packages/editor/src/styles.css). The token for the panel's
 * calls is written into it by the server.
 */
export function panelPage(token: string): string {
  return PAGE.replace('/*__KEYS_STYLE__*/', () => KEYS_STYLE)
    .replace('<!--__KEYS_CARD__-->', () => KEYS_CARD)
    .replace('/*__KEYS_SCRIPT__*/', () => KEYS_SCRIPT)
    .replace('__TOKEN__', token);
}

const PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>KichiCreator Server</title>
<style>
:root {
  --bg: #f4f2ee; --surface: #ffffff; --surface-2: #faf8f4; --ink: #1f1d1a; --muted: #6b665d;
  --line: #e3ded4; --line-strong: #cfc8ba; --accent: #a2700f; --accent-soft: #f6ead0;
  --accent-ink: #ffffff; --ok: #2f7a4f; --warn: #8a5a00; --error: #b3261e; --radius: 8px;
  --shadow: 0 1px 2px rgba(40,30,10,.06), 0 2px 8px rgba(40,30,10,.05);
  color-scheme: light;
  font: 15px/1.5 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #15171b; --surface: #1d2026; --surface-2: #22262d; --ink: #e9e6df; --muted: #a19b8f;
    --line: #2e323a; --line-strong: #3d424c; --accent: #e4ad45; --accent-soft: #3a2f1a;
    --accent-ink: #17130b; --ok: #6cc391; --warn: #e9b85a; --error: #ff8a80;
    --shadow: 0 1px 2px rgba(0,0,0,.3), 0 2px 8px rgba(0,0,0,.2); color-scheme: dark;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); }
main { max-width: 960px; margin: 0 auto; padding: 24px 16px 64px; }
header { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; }
h1 { font-size: 26px; margin: 0; }
h2 { font-size: 18px; margin: 0 0 4px; }
p { margin: 4px 0 12px; }
.muted { color: var(--muted); }
.card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius);
  box-shadow: var(--shadow); padding: 20px; margin-bottom: 16px; }
.pill { display: inline-flex; align-items: center; gap: 8px; border-radius: 999px; padding: 4px 14px;
  font-weight: 600; background: var(--surface-2); border: 1px solid var(--line-strong); }
.dot { width: 10px; height: 10px; border-radius: 50%; background: var(--muted); }
.pill.running .dot { background: var(--ok); }
.pill.starting .dot, .pill.stopping .dot { background: var(--warn); animation: pulse 1s infinite; }
@keyframes pulse { 50% { opacity: .3; } }
.big { font-size: 20px; font-weight: 600; margin: 0 0 12px; }
.row { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; }
button { font: inherit; font-weight: 600; border-radius: var(--radius); border: 1px solid var(--line-strong);
  background: var(--surface-2); color: var(--ink); padding: 10px 18px; cursor: pointer; }
button:hover:not(:disabled) { border-color: var(--accent); }
button:disabled { opacity: .45; cursor: not-allowed; }
button.primary { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
button.danger { color: var(--error); }
button.big-btn { font-size: 17px; padding: 14px 26px; }
button.small { padding: 5px 12px; font-size: 14px; }
input[type=text], input[type=email], input[type=number], textarea { font: inherit; width: 100%; padding: 9px 11px;
  border-radius: var(--radius); border: 1px solid var(--line-strong); background: var(--surface); color: var(--ink); }
label { display: block; font-weight: 600; margin: 12px 0 4px; }
.hint { font-weight: 400; color: var(--muted); font-size: 13px; }
.notice { border-radius: var(--radius); padding: 10px 14px; margin: 0 0 14px; background: var(--accent-soft); }
.notice.error { background: transparent; border: 1px solid var(--error); color: var(--error); }
.addr { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 4px 0; }
#local-addresses { margin-top: 8px; }
select { font: inherit; padding: 8px 10px; border-radius: var(--radius); border: 1px solid var(--line-strong);
  background: var(--surface); color: var(--ink); max-width: 100%; }
#backup-settings input[type=number] { width: 5.5em; }
#b-more { margin-top: 12px; }
#b-more summary { cursor: pointer; font-weight: 600; }
.warn { display: block; font-weight: 400; color: var(--error); font-size: 13px; }
#backup-settings [hidden] { display: none; }
#local-addresses summary { cursor: pointer; font-weight: 600; }
.addr code { background: var(--surface-2); border: 1px solid var(--line); border-radius: 6px; padding: 2px 8px; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--line); }
th { color: var(--muted); font-weight: 600; font-size: 13px; }
#log { background: #101114; color: #e6e1d6; border-radius: var(--radius); padding: 12px; height: 320px;
  overflow: auto; font: 12.5px/1.45 ui-monospace, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
#log .database { color: #9c9483; } #log .app { color: #e4ad45; } #log .hub { color: #7fb3d9; }
dialog { border: 1px solid var(--line-strong); border-radius: var(--radius); background: var(--surface);
  color: var(--ink); max-width: 520px; padding: 24px; box-shadow: var(--shadow); }
dialog::backdrop { background: rgba(0,0,0,.45); }
.soon { opacity: .6; }
/*__KEYS_STYLE__*/
</style>
</head>
<body>
<main>
  <header>
    <h1>KichiCreator Server</h1>
    <span id="pill" class="pill stopped"><span class="dot"></span><span id="pill-text">Stopped</span></span>
  </header>
  <div id="notice" class="notice" hidden></div>

  <section class="card" id="server">
    <h2>Server</h2>
    <p id="summary" class="big">Stopped</p>
    <p id="parts" class="muted" data-parts>Website: stopped. Game: stopped. Database: stopped.</p>
    <div class="row">
      <button id="launch" class="primary big-btn">Launch</button>
      <button id="restart" class="big-btn">Restart</button>
      <button id="shutdown" class="big-btn danger">Shutdown</button>
    </div>
    <p class="muted" id="shutdown-hint">Shutdown saves every player, makes a last backup and stops the database. Launch starts everything again.</p>
    <h2 style="margin-top:16px">Addresses</h2>
    <div id="addresses" class="muted">Launch the server to play.</div>
    <details id="local-addresses"><summary>More options</summary>
      <p class="muted">The addresses on this computer and your home network, for hosting on your own computer.</p>
      <div id="local-list"></div>
    </details>
    <h2 style="margin-top:16px">Game version</h2>
    <p id="version-line" class="big">Checking...</p>
    <div class="row">
      <button id="check-updates">Check for updates</button>
      <button id="update-newest" class="primary">Update</button>
      <button id="go-back">Go back to the previous version</button>
    </div>
    <p class="muted" id="versions-note"></p>
    <table id="versions-table" hidden><thead><tr><th>Version</th><th>Released</th><th></th></tr></thead><tbody id="versions"></tbody></table>
  </section>

  <section class="card">
    <h2>Announcement</h2>
    <p class="muted">Shown to everyone who is online now, in the game's chat.</p>
    <textarea id="announce-text" rows="2" maxlength="500" placeholder="For example: The server restarts in 10 minutes."></textarea>
    <div class="row" style="margin-top:10px"><button id="announce" class="primary">Send to everyone online</button>
    <span id="announce-last" class="muted"></span></div>
  </section>

  <section class="card">
    <h2>Save the game to GitHub</h2>
    <p class="muted">Writes the game as it is published (maps, items, text, pictures) as readable files and commits what changed to your GitHub branch, so the admin can review it. Set the repository and branch in the editor, under Settings, Editor, Save to GitHub. The Save token is set under Keys and tokens below (or in the editor): it is kept in the game, never shown again, and has a Test.</p>
    <label for="save-message">Message for the commit <span class="hint">Leave empty for "Game edits from this server on today's date".</span></label>
    <input id="save-message" type="text" maxlength="500" autocomplete="off">
    <div class="row" style="margin-top:10px"><button id="save-game" class="primary">Save to GitHub</button>
    <button id="download-game">Download as a zip</button>
    <span id="save-last" class="muted"></span></div>
    <p class="muted" id="save-result" style="margin-top:10px"></p>
  </section>

  <section class="card">
    <h2>Backups</h2>
    <p class="muted" id="backup-summary"></p>
    <div class="row" style="margin-bottom:12px"><button id="backup-now">Back up now</button></div>
    <table><thead><tr><th>Date and time</th><th>Size</th><th></th></tr></thead><tbody id="backups"></tbody></table>
    <p class="muted" id="backups-empty" hidden>No backups yet.</p>
    <div id="backup-settings">
      <label class="check"><input id="b-on" type="checkbox"> Make backups on a schedule <span class="hint">While the server runs. You can always press Back up now.</span></label>
      <label for="b-when">When</label>
      <div class="row">
        <select id="b-when">
          <option value="15">Every 15 minutes</option>
          <option value="30">Every 30 minutes</option>
          <option value="60">Every hour</option>
          <option value="hours">Every few hours</option>
          <option value="daily">Every day at a set time</option>
          <option value="weekly">On chosen days at a set time</option>
        </select>
        <span id="b-hours-box">every <input id="b-hours" type="number" min="2" max="24" aria-label="Hours between backups"> hours</span>
        <span id="b-time-box">at <input id="b-time" type="time" aria-label="Time of the backup"></span>
      </div>
      <div class="row" id="b-days" style="margin-top:8px"></div>
      <p class="hint">Times are this computer's own time.</p>
      <label for="b-keep">How long to keep them</label>
      <div class="row">
        <select id="b-keep">
          <option value="default">Every backup for 24 hours, then one an hour for 7 days, then one a day for 30 days</option>
          <option value="newest">Keep the newest few</option>
          <option value="days">Keep them for some days</option>
        </select>
        <span id="b-count-box">keep the newest <input id="b-count" type="number" min="1" max="1000" aria-label="Backups to keep"></span>
        <span id="b-keep-days-box">for <input id="b-keep-days" type="number" min="1" max="365" aria-label="Days to keep backups"> days</span>
      </div>
      <p class="hint" id="b-keep-days-hint">The newest 10 are always kept, so a long break never empties it.</p>
      <p class="hint">Backups made before an update or a restore are kept at least 30 days whatever you choose.</p>
      <details id="b-more"><summary>More options</summary>
        <label class="check"><input id="b-update" type="checkbox"> Back up before an update <span class="warn" id="b-update-warn" hidden>Without it, a failed update cannot be undone from a backup.</span></label>
        <label class="check"><input id="b-restore" type="checkbox"> Back up before a restore <span class="warn" id="b-restore-warn" hidden>Without it, the game as it was before a restore is lost.</span></label>
        <label class="check"><input id="b-shutdown" type="checkbox"> Back up at shutdown <span class="warn" id="b-shutdown-warn" hidden>Without it, what happened since the last backup is not in any backup.</span></label>
      </details>
      <div class="row" style="margin-top:14px"><button id="save-backups" class="primary">Save backup settings</button>
      <span class="muted">Applies at once.</span></div>
    </div>
    <p class="muted" style="margin-top:12px">The files are in the <b>backups</b> folder beside this app.</p>
  </section>

  <section class="card">
    <h2>Settings</h2>
    <label for="s-email">Your email (the editor admin) <span class="hint">Sign up in the game with this email to open the editor.</span></label>
    <input id="s-email" type="email" autocomplete="off">
    <label for="s-port">Game port <span class="hint">Players and the editor connect here. 3000 is fine unless another program uses it.</span></label>
    <input id="s-port" type="number" min="1024" max="65535">
    <label for="s-url">Public address <span class="hint">Only if the game is reachable from the internet, for example https://play.example.com. Leave empty to play on this computer or your home network.</span></label>
    <input id="s-url" type="text" autocomplete="off">
    <label class="check"><input id="s-website" type="checkbox"> Website at the front of this address <span class="hint">Shows the website at the address itself and moves the game to /play (for example https://my-game.example.com/play). Leave it unticked to play at the address itself. Applies the next time the server starts.</span></label>
    <label class="check"><input id="s-tunnel" type="checkbox"> Players come through a tunnel <span class="hint">Tick this only if you use a tunnel program on this computer (Cloudflare Tunnel, ngrok). Leave it unticked if you forward the port on your router, or play only at home.</span></label>
    <div class="row" style="margin-top:14px"><button id="save-settings" class="primary">Save settings</button>
    <span class="muted">Applies the next time the server starts.</span></div>
    <label for="s-repo">Release source <span class="hint">Where new versions are fetched from: a GitHub repository, written owner/name.</span></label>
    <input id="s-repo" type="text" autocomplete="off">
    <label class="soon"><input type="checkbox" disabled> Start with Windows <span class="hint">coming later</span></label>
  </section>

  <!--__KEYS_CARD__-->

  <section class="card">
    <h2>Live log</h2>
    <div id="log" aria-live="off"></div>
    <div class="row" style="margin-top:10px"><label style="margin:0;font-weight:400"><input type="checkbox" id="follow" checked> Follow the newest line</label></div>
  </section>

  <section class="card">
    <h2>Close this app</h2>
    <p class="muted">Stops the game and the database cleanly, then closes. You can also close the black window, but this is gentler.</p>
    <button id="quit" class="danger">Shut down and close</button>
  </section>
</main>

<dialog id="restore-dialog">
  <h2>Go back to this backup?</h2>
  <p id="restore-what"></p>
  <p>The server will <b>restart</b>. Everyone online is saved and disconnected first, and the
  <b>current state is saved as a backup</b> before anything is replaced, so you can come back to it.</p>
  <div class="row" style="justify-content:flex-end">
    <button id="restore-cancel">Cancel</button>
    <button id="restore-go" class="primary">Restore and restart</button>
  </div>
</dialog>

<dialog id="version-dialog">
  <h2 id="version-title">Change the game version?</h2>
  <p id="version-what"></p>
  <pre id="version-notes" class="muted" style="white-space:pre-wrap;max-height:200px;overflow:auto"></pre>
  <p id="version-warn" class="notice" hidden></p>
  <p>The server will <b>stop and open again by itself</b>. Everyone online is saved and disconnected first,
  and a backup <b>saved before an update</b> is made. Your data and backups are not touched. If the new version does
  not start, the app goes back to this one and puts the data back as it was.</p>
  <div class="row" style="justify-content:flex-end">
    <button id="version-cancel">Cancel</button>
    <button id="version-go" class="primary">Continue</button>
  </div>
</dialog>

<script>
const TOKEN = '__TOKEN__';
const $ = (id) => document.getElementById(id);
let st = null, lastLog = 0, pending = null, pendingVersion = null;

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-panel-token': TOKEN, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
function say(text, error) {
  const n = $('notice');
  n.hidden = !text; n.textContent = text || ''; n.className = 'notice' + (error ? ' error' : '');
}
async function act(button, path, body) {
  try { say(''); await api(path, body); await refresh(); }
  catch (e) { say(e.message, true); }
}
const WORDS = { stopped: 'Stopped', starting: 'Starting...', running: 'Running', stopping: 'Stopping...' };
function ago(sec) {
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return d ? d + ' d ' + h + ' h' : h ? h + ' h ' + m + ' min' : m + ' min';
}
function when(iso) {
  return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}
function size(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
function copyButton(text) {
  const b = document.createElement('button'); b.className = 'small'; b.textContent = 'Copy';
  b.onclick = () => { navigator.clipboard.writeText(text); b.textContent = 'Copied'; setTimeout(() => b.textContent = 'Copy', 1500); };
  return b;
}
function addr(label, url) {
  const d = document.createElement('div'); d.className = 'addr';
  const l = document.createElement('span'); l.textContent = label; l.style.minWidth = '150px';
  const c = document.createElement('code'); c.textContent = url;
  d.append(l, c, copyButton(url));
  if (st && st.status === 'running') { const o = document.createElement('a'); o.href = url; o.target = '_blank'; o.textContent = 'Open'; d.append(o); }
  return d;
}
function render() {
  const s = st;
  $('pill').className = 'pill ' + s.status; $('pill-text').textContent = WORDS[s.status];
  let line = WORDS[s.status];
  if (s.status === 'running') line = 'Running' + (s.players !== null ? ' - ' + s.players + (s.players === 1 ? ' player' : ' players') + ' online' : '') + (s.uptimeSeconds !== null ? ' - up ' + ago(s.uptimeSeconds) : '');
  if (s.busy) line = s.busy + '...';
  $('summary').textContent = line;
  // The website (the hub) and the game are two programs: the game can be stopped while the website stays up.
  const word = (x) => (WORDS[x] || x).replace('...', '').toLowerCase();
  $('parts').textContent = 'Website: ' + word(s.hub ? s.hub.status : 'stopped') + '. Game: ' + word(s.status) + '. Database: ' + s.database + '.';
  if (s.error) say(s.error, true); else if ($('notice').classList.contains('error')) say('');
  const idle = !s.busy;
  $('launch').disabled = !idle || s.status !== 'stopped';
  $('restart').disabled = !idle || s.status !== 'running';
  $('shutdown').disabled = !idle || (s.status === 'stopped' && s.database === 'stopped');
  $('announce').disabled = s.status !== 'running';
  $('save-game').disabled = $('download-game').disabled = s.status !== 'running';
  $('backup-now').disabled = !idle || s.database !== 'running';
  // Players reach the game through its public address (H4e); the local ones are under More options.
  const a = $('addresses'); a.replaceChildren();
  if (s.settings.publicUrl) a.append(addr('Play', s.addresses.players), addr('Editor', s.addresses.editor));
  else a.append('Players reach the game through its public address. Set it in Settings, Public address, below.');
  // Every address comes from the agent (addressesFor): the page builds none itself.
  const l = $('local-list'); l.replaceChildren();
  l.append(addr('Play (this computer)', s.addresses.local), addr('Editor (this computer)', s.addresses.localEditor));
  if (s.addresses.network) l.append(addr('Play (home network)', s.addresses.network), addr('Editor (home network)', s.addresses.networkEditor));
  renderVersions(s.versions, idle);
  $('backup-summary').textContent = s.backups.count + ' saved' + (s.backups.lastAt ? '. Last: ' + when(s.backups.lastAt) : '') + '. ' + (s.backups.scheduled && s.backups.nextAt ? 'Next: ' + when(s.backups.nextAt) + (s.status === 'running' ? '' : ' (when the server runs)') + '.' : 'Scheduled backups are off.');
  if (!$('backup-settings').dataset.dirty) showBackupSettings(s.settings.backups);
  const sl = $('save-last'); sl.replaceChildren();
  if (s.lastSave) { sl.append('Last saved ' + when(s.lastSave.at) + ': '); const l = document.createElement('a'); l.href = s.lastSave.url; l.target = '_blank'; l.rel = 'noopener noreferrer'; l.textContent = 'see the commit'; sl.append(l); }
  $('announce-last').textContent = s.lastAnnouncement ? 'Last sent ' + when(s.lastAnnouncement.at) : '';
  for (const [id, key] of [['s-email', 'staffEmail'], ['s-port', 'gamePort'], ['s-url', 'publicUrl']]) {
    if (document.activeElement !== $(id) && !$(id).dataset.dirty) $(id).value = s.settings[key];
  }
  if (!$('s-website').dataset.dirty) $('s-website').checked = !!s.settings.website;
  if (!$('s-tunnel').dataset.dirty) $('s-tunnel').checked = !!s.settings.tunnel;
  if (document.activeElement !== $('s-repo') && !$('s-repo').dataset.dirty) $('s-repo').value = s.settings.releaseRepo;
}
function renderVersions(v, idle) {
  $('version-line').textContent = (v.running ? 'Running ' + v.running : 'Running a copy that is not a released version') + (v.previous ? '. Previous: ' + v.previous : '.');
  // When the running version is not in the list and its age is unknown, the newest listed one is offered.
  const notListed = !!v.running && !!v.checked && v.checked.releases.every((r) => r.relation === 'unknown');
  const newest = v.checked ? v.checked.releases.find((r) => (r.relation === 'newer' || notListed) && !r.problem) : null;
  $('check-updates').disabled = !idle;
  $('update-newest').disabled = !idle || !newest || !!v.cannotUpdate;
  $('update-newest').textContent = newest ? 'Update to ' + newest.tag : 'Update';
  $('update-newest').onclick = () => newest && askVersion('update', newest);
  $('go-back').disabled = !idle || !v.previous || !!v.cannotUpdate;
  $('go-back').textContent = v.previous ? 'Go back to ' + v.previous : 'Go back to the previous version';
  $('go-back').onclick = () => askVersion('back', { tag: v.previous, notes: '', relation: 'older' });
  let note = '';
  if (v.cannotUpdate) note = v.cannotUpdate;
  else if (v.checked && v.checked.error) note = v.checked.error;
  else if (v.checked) note = v.checked.releases.length ? (notListed && newest ? 'The version that runs (' + v.running + ') is not in this list. The newest here is ' + newest.tag + '.' : newest ? 'A newer version is ready: ' + newest.tag + '.' : 'You have the newest version.') + ' Checked ' + when(v.checked.at) + ' in ' + v.source.repo + '.' : 'No released versions in ' + v.source.repo + '.';
  else note = 'Press Check for updates to see the released versions in ' + v.source.repo + '.';
  if (v.last) note += ' Last change: ' + v.last.message;
  $('versions-note').textContent = note;
  const body = $('versions'); body.replaceChildren();
  const list = v.checked ? v.checked.releases : [];
  $('versions-table').hidden = list.length === 0;
  for (const r of list) {
    const tr = document.createElement('tr');
    const t1 = document.createElement('td'); t1.textContent = r.tag + (r.relation === 'running' ? ' (running)' : '') + (r.name && r.name !== r.tag ? ' - ' + r.name : '');
    if (r.problem) { const p = document.createElement('div'); p.className = 'hint'; p.textContent = r.problem; t1.append(p); }
    const t2 = document.createElement('td'); t2.textContent = r.publishedAt ? when(r.publishedAt) : '';
    const t3 = document.createElement('td'); t3.style.textAlign = 'right';
    if (r.relation !== 'running') {
      const b = document.createElement('button'); b.className = 'small'; b.textContent = r.relation === 'older' ? 'Go to this older version...' : 'Update to this...';
      b.disabled = !idle || !!r.problem || !!v.cannotUpdate;
      b.onclick = () => askVersion('update', r);
      t3.append(b);
    }
    tr.append(t1, t2, t3); body.append(tr);
    if (r.notes) { const n = document.createElement('tr'); const c = document.createElement('td'); c.colSpan = 3; c.className = 'muted'; c.style.whiteSpace = 'pre-wrap'; c.textContent = r.notes; n.append(c); body.append(n); }
  }
}
function askVersion(kind, r) {
  pendingVersion = { kind, tag: r.tag };
  $('version-title').textContent = kind === 'back' ? 'Go back to ' + r.tag + '?' : (r.relation === 'older' ? 'Go to the older version ' : 'Update to ') + r.tag + '?';
  $('version-what').textContent = 'Now running: ' + (st.versions.running || 'a copy that is not a released version') + '.';
  $('version-notes').textContent = r.notes || '';
  const warn = $('version-warn');
  warn.hidden = !(kind === 'back' || r.relation === 'older');
  warn.textContent = 'This is an older version. If a newer version changed the database, the older one may not start. Then the app comes back to the version you have now. To really get the old data back, restore the backup saved before the update.';
  $('version-dialog').showModal();
}
async function loadBackups() {
  const { backups } = await api('/api/backups');
  const body = $('backups'); body.replaceChildren();
  $('backups-empty').hidden = backups.length > 0;
  for (const b of backups) {
    const tr = document.createElement('tr');
    const t1 = document.createElement('td'); t1.textContent = when(b.at) + (b.kind === 'update' ? ' (saved before an update)' : b.pinned ? ' (saved before a restore)' : '');
    const t2 = document.createElement('td'); t2.textContent = size(b.size);
    const t3 = document.createElement('td'); t3.style.textAlign = 'right';
    const r = document.createElement('button'); r.className = 'small'; r.textContent = 'Restore...';
    r.disabled = !!(st && st.busy);
    r.onclick = () => { pending = b; $('restore-what').textContent = 'Backup from ' + when(b.at) + ' (' + size(b.size) + ').'; $('restore-dialog').showModal(); };
    t3.append(r); tr.append(t1, t2, t3); body.append(tr);
  }
}
let restarting = false;
let restartingAt = 0;
async function refresh() {
  try {
    st = await api('/api/status'); render();
    // An update that was refused before the hand-over leaves this same app running: stop waiting for a restart.
    if (restarting && !st.busy && Date.now() - restartingAt > 8000) restarting = false;
  }
  catch (e) {
    // After an update the app is a new program with a new token: when it answers again, load the page again.
    if (restarting) { try { const r = await fetch('/ping'); if (r.ok) location.reload(); } catch {} return; }
    say('Lost contact with the app. Is its window still open?', true);
  }
}
// Backups (H4g): the form shows the saved settings until it is changed, then what was chosen.
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
for (const d of [1, 2, 3, 4, 5, 6, 0]) {
  const l = document.createElement('label'); l.className = 'check'; l.style.margin = '0';
  const c = document.createElement('input'); c.type = 'checkbox'; c.value = String(d); c.className = 'b-day';
  l.append(c, ' ' + DAYS[d]); $('b-days').append(l);
}
const dayBoxes = () => [...document.querySelectorAll('.b-day')];
function showBackupChoices() {
  const w = $('b-when').value, k = $('b-keep').value;
  $('b-hours-box').hidden = w !== 'hours';
  $('b-time-box').hidden = w !== 'daily' && w !== 'weekly';
  $('b-days').hidden = w !== 'weekly';
  $('b-count-box').hidden = k !== 'newest';
  $('b-keep-days-box').hidden = $('b-keep-days-hint').hidden = k !== 'days';
  for (const id of ['update', 'restore', 'shutdown']) $('b-' + id + '-warn').hidden = $('b-' + id).checked;
}
function showBackupSettings(b) {
  $('b-on').checked = b.scheduled;
  const sc = b.schedule;
  $('b-when').value = sc.kind === 'every' ? (sc.minutes <= 60 ? String(sc.minutes) : 'hours') : sc.kind;
  $('b-hours').value = sc.kind === 'every' && sc.minutes > 60 ? sc.minutes / 60 : 2;
  $('b-time').value = sc.time || '03:00';
  for (const c of dayBoxes()) c.checked = sc.kind === 'weekly' ? sc.days.includes(Number(c.value)) : c.value === '1';
  $('b-keep').value = b.keep.kind;
  $('b-count').value = b.keep.kind === 'newest' ? b.keep.count : 50;
  $('b-keep-days').value = b.keep.kind === 'days' ? b.keep.days : 30;
  $('b-update').checked = b.beforeUpdate; $('b-restore').checked = b.beforeRestore; $('b-shutdown').checked = b.beforeShutdown;
  showBackupChoices();
}
function backupBody() {
  const w = $('b-when').value, k = $('b-keep').value;
  const schedule = w === 'daily' ? { kind: 'daily', time: $('b-time').value }
    : w === 'weekly' ? { kind: 'weekly', time: $('b-time').value, days: dayBoxes().filter((c) => c.checked).map((c) => Number(c.value)) }
    : { kind: 'every', minutes: w === 'hours' ? Number($('b-hours').value) * 60 : Number(w) };
  const keep = k === 'newest' ? { kind: 'newest', count: $('b-count').value } : k === 'days' ? { kind: 'days', days: $('b-keep-days').value } : { kind: 'default' };
  return { scheduled: $('b-on').checked, schedule, keep, beforeUpdate: $('b-update').checked, beforeRestore: $('b-restore').checked, beforeShutdown: $('b-shutdown').checked };
}
for (const e of ['input', 'change']) $('backup-settings').addEventListener(e, () => { $('backup-settings').dataset.dirty = '1'; showBackupChoices(); });
$('save-backups').onclick = async () => {
  try {
    say('');
    // The other settings go as they are saved, so unsaved changes in the Settings card stay unsaved.
    await api('/api/settings', { ...st.settings, backups: backupBody() });
    delete $('backup-settings').dataset.dirty;
    await refresh(); say('Backup settings saved.');
  } catch (e) { say(e.message, true); }
};
/*__KEYS_SCRIPT__*/
async function pollLog() {
  try {
    const { lines } = await api('/api/logs?since=' + lastLog);
    if (!lines.length) return;
    const box = $('log');
    for (const l of lines) {
      const d = document.createElement('div'); d.className = l.source;
      d.textContent = new Date(l.at).toLocaleTimeString() + '  ' + (l.source === 'hub' ? '[website] ' : l.source === 'game' ? '[game] ' : '') + l.text; box.append(d); lastLog = l.id;
    }
    while (box.childElementCount > 500) box.firstChild.remove();
    if ($('follow').checked) box.scrollTop = box.scrollHeight;
  } catch {}
}
$('check-updates').onclick = async () => {
  $('check-updates').disabled = true; say('Checking...');
  try { await api('/api/versions/check', {}); say(''); } catch (e) { say(e.message, true); }
  await refresh();
};
$('version-cancel').onclick = () => $('version-dialog').close();
$('version-go').onclick = async () => {
  $('version-dialog').close();
  if (!pendingVersion) return;
  try {
    say('');
    await api(pendingVersion.kind === 'back' ? '/api/go-back' : '/api/update', { tag: pendingVersion.tag });
    restarting = true; restartingAt = Date.now();
    say('Working on it: the game version changes, the app closes and opens again by itself. This page loads again when it is back. Watch the log below.');
    await refresh();
  } catch (e) { say(e.message, true); }
};
$('launch').onclick = (e) => act(e.target, '/api/launch', {});
$('restart').onclick = (e) => act(e.target, '/api/restart', {});
$('shutdown').onclick = (e) => { if (confirm('Stop the game for everyone? Players are saved and disconnected.')) act(e.target, '/api/shutdown', {}); };
$('backup-now').onclick = async (e) => { e.target.disabled = true; try { say(''); await api('/api/backups', {}); await loadBackups(); } catch (x) { say(x.message, true); } await refresh(); };
$('announce').onclick = async () => {
  try { say(''); await api('/api/announce', { text: $('announce-text').value }); $('announce-text').value = ''; await refresh(); }
  catch (e) { say(e.message, true); }
};
$('save-game').onclick = async (e) => {
  const b = e.target; b.disabled = true; $('save-result').replaceChildren();
  try {
    say('');
    const r = await api('/api/save-game', { message: $('save-message').value });
    const out = $('save-result');
    if (!r.changed) out.textContent = 'Nothing has changed since the last save, so nothing was saved.';
    else {
      const f = r.files || {};
      out.append('Saved: ' + (f.added || 0) + ' new, ' + (f.changed || 0) + ' changed, ' + (f.removed || 0) + ' removed files on ' + r.branch + '. ');
      const l = document.createElement('a'); l.href = r.url; l.target = '_blank'; l.rel = 'noopener noreferrer'; l.textContent = 'See the commit'; out.append(l);
      $('save-message').value = '';
    }
    await refresh();
  } catch (x) { say(x.message, true); }
  b.disabled = false;
};
$('download-game').onclick = async (e) => {
  const b = e.target; b.disabled = true;
  try {
    say('');
    const res = await fetch('/api/game-zip', { method: 'POST', headers: { 'x-panel-token': TOKEN, 'content-type': 'application/json' }, body: '{}' });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Something went wrong.');
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob()); a.download = name ? name[1] : 'game.zip';
    document.body.append(a); a.click(); a.remove();
  } catch (x) { say(x.message, true); }
  b.disabled = false;
};
function settingsBody() {
  return { staffEmail: $('s-email').value, gamePort: $('s-port').value, publicUrl: $('s-url').value, website: $('s-website').checked, tunnel: $('s-tunnel').checked, releaseRepo: $('s-repo').value };
}
$('save-settings').onclick = async () => {
  try {
    say('');
    await api('/api/settings', settingsBody());
    for (const id of ['s-email', 's-port', 's-url', 's-website', 's-tunnel', 's-repo']) delete $(id).dataset.dirty;
    await refresh(); say('Settings saved. They apply the next time the server starts.');
  } catch (e) { say(e.message, true); }
};
for (const id of ['s-email', 's-port', 's-url', 's-website', 's-tunnel', 's-repo']) $(id).oninput = () => { $(id).dataset.dirty = '1'; };
$('restore-cancel').onclick = () => $('restore-dialog').close();
$('restore-go').onclick = () => { $('restore-dialog').close(); if (pending) act(null, '/api/restore', { name: pending.name }); };
$('quit').onclick = async () => {
  if (!confirm('Stop the game and the database and close this app?')) return;
  try { await api('/api/quit', {}); document.body.innerHTML = '<main><p class="big">Shutting down. You can close this tab.</p></main>'; } catch (e) { say(e.message, true); }
};
refresh(); loadBackups(); pollLog(); loadKeys();
setInterval(refresh, 2000); setInterval(pollLog, 1000); setInterval(loadBackups, 10000); setInterval(loadKeys, 5000);
</script>
</body>
</html>`;
