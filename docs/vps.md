# Put KichiCreator Server on a VPS (B1)

This is the guide for running the game on a rented server, with your own address and https, as a service that starts by
itself. The one command does the whole setup. The web pages (website, game, editor, Painter) are the same as on your own
computer; the server has no screen, you only reach it through the browser and a console over SSH.

Everything below says `pocketms.com`: use your own domain if it is another. (The domain is pocketms.com for everything until
you say kichicreator.com is bought.)

**One game, yours (owner, 14 November).** The address shows the game's own website (`packages/site`, see
docs/server-app.md "Put the website at the front of your address"), the game is at `/play`, the editor at `/editor/` and
Painter at `/painter/`. You run the live server from the website: sign in, **Your account**, **Run the server**
(docs/server-app.md "Run the live server from the website"). There is no hub and no other creators' games; a machine
that was set up as the Kichi hub moves over as in "From the hub to your own game" below.

## 1. Rent the server

- A VPS with Ubuntu 24.04 (the plain "Ubuntu 24.04" image, 64-bit Intel or AMD), in the US East (for example Hetzner
  Ashburn).
- **4 cores, 8 GB of memory, 75 GB of disk or more.** 4 GB of memory works for a few people but is the least.
- Note the server's IP address. The provider asks how you will sign in: choose the root password they email you, or an SSH
  key (a file on your computer that works like a password; the provider's page explains how to make one). Most providers also
  have a **web console** button on the server's page: a terminal in your browser. It is enough for this whole guide, and you
  can paste the command into it.

## 2. Point the domain at it

At the company where you bought `pocketms.com` (the registrar), or at Cloudflare if its name servers are in use, make two
**A records** (a line that says "this name is at this IP address") to the server's IP address:

| Name  | Type | Value           |
| ----- | ---- | --------------- |
| `@`   | A    | the server's IP |
| `www` | A    | the server's IP |

With Cloudflare, set both to **DNS only** (the grey cloud, proxy off) until the site works over https; leave the proxy
off after that too: with it on, every player would look like they come from Cloudflare's addresses to the server's limits. Wait a few minutes. `ping pocketms.com` should show the server's address.

## 3. The one command

Open a terminal on the server: the provider's web console, or on your own computer (Terminal on Mac and Linux, PowerShell on
Windows) type `ssh root@<the IP>`. Then paste this, with your own domain and email:

```
curl -fsSL https://github.com/maplelite/kichicreator-releases/releases/latest/download/install.sh | bash -s -- --domain pocketms.com --email you@example.com
```

Leave `--domain` and `--email` out and it asks for them. The email becomes the editor admin and is where Let's Encrypt (the
free https certificates) writes if something is wrong with the certificate.

What it does, in order, and says as it goes: checks that it is Ubuntu 24.04 on a 64-bit Intel or AMD machine (it stops with a
plain sentence if not); downloads the newest KichiCreator Server for Linux and **checks it against `SHA256SUMS.txt` before
anything is installed** (a download that does not match stops everything); makes a user `kichicreator` that owns the app;
installs the program in `/var/lib/kichicreator`; writes the first settings (your email as the editor admin, the public
address `https://pocketms.com`, the website on, the players' port 3000); installs Caddy (the small program that fetches the https certificate and passes visitors to the game; from its own signed
apt repository, which is the package source Ubuntu installs from) with a Caddyfile (Caddy's settings file) for `pocketms.com` (and `www` sent to it) and automatic https; turns the firewall on with only SSH, 80 and
443 open; turns on automatic security updates; installs the systemd service `kichicreator` (systemd is what starts programs on the server; the service starts at boot and
restarts the game if it stops) and starts it.

It takes a few minutes. A good run ends with the lines `Done. The first start makes the database and the world...` and
`Sign in at https://pocketms.com : sign up with ...`. The game's first start makes the database and the world, which takes a few more. Then open
`https://pocketms.com`.

**Run it again whenever you like.** It changes nothing that is already right and puts back what is not (a deleted file, an
edited service). It does not download again when the program is installed (updates are the Server tab's job), and it keeps the
changes you made in the control panel.

Other options: `--dry-run` shows every step and changes nothing; `--reinstall` puts the program folders of the newest release
back (data and backups stay); `--ssh-port 2222` if your SSH is not on 22 (it keeps the port you are signed in on open by
itself); `--help`.

## 4. Sign in for the first time

Open `https://pocketms.com` and **sign up at once with the email you gave the command, before you tell anyone the address**:
there is no mail yet, so nobody confirms an email, and whoever signs up first with that email gets the editor admin role
(see the staff email paragraph in docs/server-app.md). Then in the editor press **Set up two-step sign-in**: with a public
address the editor asks for an authenticator code at every sign-in (also in docs/server-app.md), and until it is set up the
admin waits at "an authenticator code at sign-in". Then **Your games**, the test game, and its **Server** tab.

## 5. Updating and the Server page

The **Server** page of the website (signed in as the owner: **Your account**, **Run the server**) has Launch, Stop,
Restart, Tell the players, Back up now and **Updates** (Update and Go back). Update downloads the newest release, checks it,
saves a backup, swaps the program folders and starts again: nothing to do on the server. Restore and Go back ask for a
fresh code from your authenticator app.

While the program restarts (a few seconds to a minute for an update or a way back), **the website stays up**: the app
keeps a copy of the website's pages in `/var/lib/kichicreator-site`, and Caddy answers the home page from it at once
while the app is away; it says the server is in maintenance until the game is back. The game, the editor and sign-in
wait: Caddy holds each request for up to a minute and answers it when the program is back. If the restart is longer
than that, a small page says "The server is restarting" and tries again by itself every few seconds. (An install made
before this needs the one command run once more, section 3, to get the copy and the new Caddyfile.)

## 6. The app's own control panel

The control panel (the app's page with Settings, keys and everything) is **only on the server itself**
(`127.0.0.1:7778` on the server: 7778, not 7777, so it does not meet the app on your own computer, which uses 7777); the firewall and Caddy do not open it to the internet. To reach it from your computer, open an SSH tunnel:

```
ssh -L 7778:127.0.0.1:7778 root@<the IP>
```

Do not change "The port players use" (3000) in Settings on the server: Caddy sends the website to port 3000, so another number makes the site show the restarting page until you change it back. Leave that window open and open `http://127.0.0.1:7778` in your browser; you should see the control panel of the server (its Settings show your domain).

## 7. Where things are

| What                          | Where                                                      |
| ----------------------------- | ---------------------------------------------------------- |
| The program and its folders   | `/var/lib/kichicreator` (owner `kichicreator`, mode 700)   |
| The database and the settings | `/var/lib/kichicreator/data` (the settings are `app.json`) |
| Backups                       | `/var/lib/kichicreator/backups`                            |
| The service                   | `/etc/systemd/system/kichicreator.service`                 |
| Caddy and the https setup     | `/etc/caddy/Caddyfile`                                     |

Backups are on the same machine as the game. **Copying them to another place (another service) is not built yet**; until it
is, now and then download `/var/lib/kichicreator/backups` to your own computer (`scp -r root@<the IP>:/var/lib/kichicreator/backups .`).

## 8. When something is wrong

- Is it running? `systemctl status kichicreator` (and `systemctl status caddy`).
- What does it say? `journalctl -u kichicreator -f` (leave with Ctrl+C); `journalctl -u caddy` for the https part.
- Start, stop, restart: `systemctl start kichicreator`, `systemctl stop kichicreator`, `systemctl restart kichicreator`. The
  service comes back by itself after a crash; **Shutdown** in the control panel and `systemctl stop` keep it stopped.
- The site says it cannot get a certificate: the domain's A records are not pointing at the server yet (or the Cloudflare proxy
  is on). Fix the records, wait, then `systemctl restart caddy`.
- You typed the domain wrong: run the command again with the right `--domain`; it writes the new address and Caddyfile. Point
  the right domain's A records at the server too.
- Anything else: **run the command again.** It repairs what it can and says what it changed.

## SECRETS_KEY and the mail server

The secrets you enter in the editor's **Settings** (the mail server's password, the sign-in providers' client secrets) are
stored encrypted (AES-256-GCM) in the database's `core_secrets` table with a key called **SECRETS_KEY**. The database and
its backups hold only the scrambled values; the key is never in them.

- **On the VPS you do nothing.** The first start of KichiCreator Server makes the key once (32 random bytes) and keeps it in
  `/var/lib/kichicreator/data/app.json` (readable only by the `kichicreator` user), then gives it to the game as `SECRETS_KEY`.
  The backups in `/var/lib/kichicreator/backups` are database dumps and do **not** contain `app.json`, so a backup file alone
  can never open a stored secret.
- **Keep a copy of the key somewhere safe and apart from the backups**, such as your password manager: open `app.json`, copy the
  `secretsKey` line. If the key is lost, the stored secrets cannot be read and you enter them again (nothing else breaks).
  A restore on a new machine needs `app.json` copied too (or the same key set again), or the secrets must be re-entered.
- **Changing the key:** set the new one as `SECRETS_KEY` and the old one as `SECRETS_KEY_PREVIOUS` for one start; the values
  move to the new key by themselves.
- **The mail server** (sign-up confirmations, password resets) is set in the editor's **Settings**, Server group, Mail: the
  mode SMTP, the host, the port, the "from" address, the user and the password. Until it is set the mails go to the server
  log: `journalctl -u kichicreator | grep -i "reset your"` shows a reset link.

## From the hub to your own game

A machine that the installer set up as the Kichi hub (`--hub`) is not changed into a one-game install in place: the
installer stops and says so. Move it over once:

1. Back up: on the server, `tar czf /root/kichicreator-hub-backup.tgz /var/lib/kichicreator` (and copy it to your own
   computer with `scp root@<the IP>:/root/kichicreator-hub-backup.tgz .`).
2. Stop and set aside the hub install: `systemctl stop kichicreator`, then
   `mv /var/lib/kichicreator /var/lib/kichicreator.hub` and `rm /etc/systemd/system/kichicreator.service`
   (and `rm -rf /etc/systemd/system/kichicreator.service.d` if it is there), then `systemctl daemon-reload`.
3. Run the one command again without `--hub` (section 3): it makes a fresh install with the new website.
4. Sign up at `https://<your domain>` with the email you gave the installer, at once (section 4).

When the new install works, `/var/lib/kichicreator.hub` can be deleted.

## What is not here yet

Docker and copying backups to another service are later blocks. On this machine the game and its website are one install;
the website is the program's front, and it is held by Caddy while the program restarts, as above.

## For the maker: how it is tested

`tools/vps/install.sh` is tested from a scratch root (`--root`): `tools/vps/install.test.ts` checks every file it writes (the
service, the Caddyfile, the firewall rules, the settings), the Ubuntu check, the checksum refusal, the dry run and running it
twice. `tools/vps/service-start.test.ts` runs the launcher's supervisor the way systemd does (no terminal, the service's
arguments) through an Update and a Go back. The non-interactive settings are the server app's `--set key=value` and
`--settings-only` options (`packages/server-app/test/set-option.test.ts`). The script is published with every release as
`install.sh` (`.github/workflows/server-app-release.yml`).
