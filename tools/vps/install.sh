#!/usr/bin/env bash
# KichiCreator Server, one command on a fresh Ubuntu 24.04 VPS (B1; docs/vps.md).
#
#   curl -fsSL https://github.com/maplelite/kichicreator-releases/releases/latest/download/install.sh \
#     | sudo bash -s -- --domain pocketms.com --email you@example.com
#
# Run as root over SSH. It checks the machine, downloads the newest KichiCreator Server for Linux and
# checks it against SHA256SUMS.txt before anything is installed, makes a user for the app, writes the
# first settings, puts Caddy (automatic https) in front, opens only SSH, 80 and 443, turns on security
# upgrades and installs a systemd service that starts the app at boot. Run it again and it changes only
# what is not right: it is safe to run as often as you like.
#
# Options
#   --domain <name>        the address people use, for example pocketms.com (asked when missing)
#   --email <address>      your email: the editor admin, and where Let's Encrypt writes (asked when missing)
#   --hub                  the Kichi hub on this one machine (docs/vps.md): the hub gets its own database,
#                          Caddy asks it before it makes a certificate, <name>.<domain> goes to each game
#   --dry-run              print every step and change nothing
#   --root <folder>        write everything under this folder and run no system command (the tests)
#   --release-url <base>   where the zip and SHA256SUMS.txt are (default: the public releases repository)
#   --ssh-port <n>         the SSH port to keep open (default: the one this session uses, else 22)
#   --reinstall            put the program folders of the newest release back (data and backups stay)
#   --help
# Tests only (environment): KICHI_OS_RELEASE, KICHI_ARCH, KICHI_ASK_STDIN, KICHI_NO_UNZIP, KICHI_SSHD_T.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

# The whole script is one function called on the last line: a download that is cut off runs nothing.
main() {

SERVICE_USER=kichicreator
APP_REAL=/var/lib/kichicreator
# The website's copy, outside the program folders, that Caddy answers from while the app restarts
# (an update): readable by Caddy, written by the app (OG6).
SITE_REAL=/var/lib/kichicreator-site
SITE_PORT=3990
GAME_PORT=3000
RELEASE_BASE_DEFAULT=https://github.com/maplelite/kichicreator-releases/releases/latest/download
ZIP_NAME=kichicreator-server-linux-x64.zip
SUMS_NAME=SHA256SUMS.txt
SIG_NAME=SHA256SUMS.txt.sig
# Signed releases (H5f): the public half of the release key (packages/agent/src/release-key.ts
# holds the same). Empty: no key yet, and the download is checked against its checksum only.
RELEASE_PUBLIC_KEY=''

DOMAIN=""
EMAIL=""
DRY=0
ROOT=""
RELEASE_BASE="$RELEASE_BASE_DEFAULT"
SSH_PORT=""
REINSTALL=0

say() { printf '%s\n' "$*"; }
die() {
  printf 'Stopped: %s\n' "$*" >&2
  exit 1
}
step() {
  STEP_N=$((STEP_N + 1))
  say ""
  say "==> $STEP_N. $*"
}
STEP_N=0

usage() {
  cat <<'HELP'
KichiCreator Server, one command on a fresh Ubuntu 24.04 VPS (docs/vps.md).
Run as root:  bash install.sh --domain pocketms.com --email you@example.com

  --domain <name>        the address people use, for example pocketms.com (asked when missing)
  --email <address>      your email: the editor admin, and where Let's Encrypt writes (asked when missing)
  --dry-run              print every step and change nothing
  --root <folder>        write everything under this folder and run no system command (the tests)
  --release-url <base>   where the zip and SHA256SUMS.txt are (default: the newest release; give the
                         address of one release, for example a pre-release, to install that one)
  --ssh-port <n>         the SSH port to keep open (default: the one this session uses, else 22)
  --reinstall            put the program folders of the newest release back (data and backups stay)
  --help
HELP
}
need_value() { [ "$1" -ge 2 ] || die "the option $2 needs a value. Run it with --help to see the options."; }

while [ $# -gt 0 ]; do
  case "$1" in
    --domain) need_value $# --domain; DOMAIN="${2:-}"; shift 2 ;;
    --email) need_value $# --email; EMAIL="${2:-}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --root) need_value $# --root; ROOT="${2:-}"; shift 2 ;;
    --release-url) need_value $# --release-url; RELEASE_BASE="${2:-}"; shift 2 ;;
    --ssh-port) need_value $# --ssh-port; SSH_PORT="${2:-}"; shift 2 ;;
    --reinstall) REINSTALL=1; shift ;;
    --hub) die "the Kichi hub install is not on this version: it installs one game, yours (docs/vps.md)." ;;
    --help | -h) usage; exit 0 ;;
    *) die "I do not know the option $1. Run it with --help to see the options." ;;
  esac
done
ROOT="${ROOT%/}"
SCRATCH=0
[ -n "$ROOT" ] && SCRATCH=1

# ---- paths (under --root when it is given) -------------------------------------------------------
APP="$ROOT$APP_REAL"
UNIT="$ROOT/etc/systemd/system/kichicreator.service"
CADDYFILE="$ROOT/etc/caddy/Caddyfile"
CADDY_KEY="$ROOT/usr/share/keyrings/caddy-stable-archive-keyring.gpg"
CADDY_LIST="$ROOT/etc/apt/sources.list.d/caddy-stable.list"
AUTO_UPGRADES="$ROOT/etc/apt/apt.conf.d/20auto-upgrades"
ACTIONS_LOG="$ROOT/var/log/kichicreator-install-actions.log"
MARKER="$APP/.install-settings"

CHANGED=0
RESTART_NEEDED=0

# ---- running things: for real, as a logged action (--root), or as a line of the plan (--dry-run) --
RUN_MARKED=0
log_action() {
  mkdir -p "$(dirname "$ACTIONS_LOG")"
  if [ "$RUN_MARKED" = 0 ]; then
    printf -- '--- run\n' >>"$ACTIONS_LOG"
    RUN_MARKED=1
  fi
  printf 'ran: %s\n' "$*" >>"$ACTIONS_LOG"
}
# sys <command...>: a command that changes the machine.
sys() {
  if [ "$DRY" = 1 ]; then
    say "would run: $*"
  elif [ "$SCRATCH" = 1 ]; then
    log_action "$*"
  elif [ "$1" = apt-get ]; then
    # A fresh image runs its own first-boot apt job: wait for its lock instead of failing.
    shift
    apt-get -o DPkg::Lock::Timeout=300 "$@" </dev/null
  else
    "$@" </dev/null
  fi
}
# done_before <logged command> <real check...>: has this been done already? (--root: look in the log)
done_before() {
  local logged="$1"
  shift
  if [ "$SCRATCH" = 1 ]; then
    [ -f "$ACTIONS_LOG" ] && grep -qF "ran: $logged" "$ACTIONS_LOG"
  else
    "$@" >/dev/null 2>&1 </dev/null
  fi
}
# put_file <path> <mode> <content>: writes the file only when it differs; says so when it did.
put_file() {
  local path="$1" mode="$2" content="$3"
  if [ -f "$path" ] && [ "$(cat "$path")" = "$content" ]; then
    [ "$(stat -c '%a' "$path")" = "$mode" ] || { [ "$DRY" = 1 ] || chmod "$mode" "$path"; }
    return 1
  fi
  if [ "$DRY" = 1 ]; then
    say "would write $path"
    return 0
  fi
  mkdir -p "$(dirname "$path")"
  printf '%s\n' "$content" >"$path.new"
  chmod "$mode" "$path.new"
  mv "$path.new" "$path"
  say "changed: $path"
  CHANGED=$((CHANGED + 1))
  return 0
}

# ---- the two questions ---------------------------------------------------------------------------
ask() {
  local prompt="$1" answer=""
  if [ -t 0 ] || [ -n "${KICHI_ASK_STDIN:-}" ]; then
    printf '%s ' "$prompt" >&2
    IFS= read -r answer || true
  elif { : </dev/tty; } 2>/dev/null; then
    printf '%s ' "$prompt" >/dev/tty
    IFS= read -r answer </dev/tty || true
  fi
  printf '%s' "$answer"
}

# ---- the first checks: nothing is written until they pass ---------------------------------------
check_system() {
  local os_file="${KICHI_OS_RELEASE:-/etc/os-release}" arch="${KICHI_ARCH:-$(uname -m)}" id="" version=""
  if [ -r "$os_file" ]; then
    id="$(sed -n 's/^ID=//p' "$os_file" | head -n 1 | tr -d '"')"
    version="$(sed -n 's/^VERSION_ID=//p' "$os_file" | head -n 1 | tr -d '"')"
  fi
  [ "$id" = ubuntu ] && [ "$version" = 24.04 ] ||
    die "this needs Ubuntu 24.04 (this machine is ${id:-unknown} ${version:-unknown}). Rent a server with Ubuntu 24.04 and run it there."
  [ "$arch" = x86_64 ] || die "this needs a 64-bit Intel or AMD machine (x86-64); this one is $arch."
  if [ "$SCRATCH" = 0 ] && [ "$DRY" = 0 ] && [ "$(id -u)" != 0 ]; then
    die "run it as root: put sudo in front of bash, or sign in as root."
  fi
}

sshd_ports() {
  local text=""
  if [ -n "${KICHI_SSHD_T:-}" ]; then
    text="$KICHI_SSHD_T"
  elif [ "$SCRATCH" = 0 ] && command -v sshd >/dev/null 2>&1; then
    text="$(sshd -T 2>/dev/null || true)"
  fi
  printf '%s\n' "$text" | awk '$1 == "port" {print $2}' | sort -un | tr '\n' ' ' | sed 's/ $//'
}

check_answers() {
  if [ -z "$DOMAIN" ]; then DOMAIN="$(ask 'Your domain (for example pocketms.com):')"; fi
  if [ -z "$EMAIL" ]; then EMAIL="$(ask 'Your email (you become the editor admin):')"; fi
  DOMAIN="$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]')"
  DOMAIN="${DOMAIN#www.}"
  [ -n "$DOMAIN" ] || die "the domain is missing. Run it again with --domain pocketms.com (your own domain)."
  printf '%s' "$DOMAIN" | grep -Eq '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' ||
    die "the domain \"$DOMAIN\" does not look like a domain name, such as pocketms.com."
  [ -n "$EMAIL" ] || die "the email is missing. Run it again with --email you@example.com."
  printf '%s' "$EMAIL" | grep -Eq '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' ||
    die "the email \"$EMAIL\" does not look like an email address."
  if [ -z "$SSH_PORT" ]; then
    SSH_PORT="$(printf '%s' "${SSH_CONNECTION:-}" | awk '{print $4}')"
    if [ -z "$SSH_PORT" ]; then
      # Under sudo SSH_CONNECTION is gone: ask sshd which ports it listens on and keep them all open.
      SSH_PORT="$(sshd_ports)"
    fi
    SSH_PORT="${SSH_PORT:-22}"
  fi
  printf '%s' "$SSH_PORT" | grep -Eq '^[0-9]{1,5}( [0-9]{1,5})*$' || die "the SSH port \"$SSH_PORT\" is not a number."
}

check_system
check_answers

say "KichiCreator Server: setting up https://$DOMAIN"
[ "$DRY" = 1 ] && say "(a dry run: nothing is changed)"

# ---- 1. the system ---------------------------------------------------------------------------------
step "Check the system"
say "Ubuntu 24.04 on x86-64, domain $DOMAIN, email $EMAIL, SSH port $SSH_PORT."

# ---- 2 and 3. download and check -------------------------------------------------------------------
NEED_PROGRAM=0
# Whether the program was here before this run: a rerun or --reinstall is an update, and its closing
# lines do not send the owner back to sign up again.
ALREADY_INSTALLED=0
# The program file alone is not the sign: a first run that stopped at a later step left it behind, and
# its owner was never told how to sign up. A run that got as far as the service counts.
if [ -x "$APP/kichicreator-server" ] && [ -f "$UNIT" ]; then
  # A machine set up as the Kichi hub (its service runs as root with --hub) is not changed into a
  # one-game install in place: its folders belong to root and hold the hub's own installs.
  if grep -q -- '--hub' "$UNIT"; then
    die "this machine runs the old Kichi hub install. Back it up, then follow docs/vps.md \"From the hub to your own game\" (a fresh install). Nothing was changed."
  fi
  ALREADY_INSTALLED=1
fi
if [ ! -x "$APP/kichicreator-server" ] || [ "$REINSTALL" = 1 ]; then NEED_PROGRAM=1; fi
WORK=""
cleanup() { [ -z "$WORK" ] || rm -rf "$WORK"; }
trap cleanup EXIT

step "Download the newest KichiCreator Server"
if [ "$NEED_PROGRAM" = 0 ]; then
  say "Already installed in $APP_REAL. Updates are made from the Server page of the website (or --reinstall)."
elif [ "$DRY" = 1 ]; then
  say "would download $RELEASE_BASE/$ZIP_NAME and $RELEASE_BASE/$SUMS_NAME"
else
  WORK="$(mktemp -d)"
  curl -fsSL --retry 3 -o "$WORK/$SUMS_NAME" "$RELEASE_BASE/$SUMS_NAME" ||
    die "could not download $SUMS_NAME from $RELEASE_BASE. Check the internet connection and run it again."
  if [ -n "$RELEASE_PUBLIC_KEY" ]; then
    curl -fsSL --retry 3 -o "$WORK/$SIG_NAME" "$RELEASE_BASE/$SIG_NAME" ||
      die "could not download $SIG_NAME from $RELEASE_BASE: this release is not signed, so it is not installed."
  fi
  curl -fsSL --retry 3 -o "$WORK/$ZIP_NAME" "$RELEASE_BASE/$ZIP_NAME" ||
    die "could not download $ZIP_NAME from $RELEASE_BASE. Check the internet connection and run it again."
fi

step "Check the download against SHA256SUMS.txt"
if [ "$NEED_PROGRAM" = 0 ]; then
  say "Nothing to check."
elif [ "$DRY" = 1 ]; then
  say "would check the zip's SHA-256 against $SUMS_NAME and stop if it differs"
else
  if [ -n "$RELEASE_PUBLIC_KEY" ]; then
    printf '%s\n' "$RELEASE_PUBLIC_KEY" > "$WORK/release-key.pem"
    base64 -d "$WORK/$SIG_NAME" > "$WORK/sums.sig" 2>/dev/null ||
      die "$SIG_NAME cannot be read, so the release cannot be trusted. Nothing was installed."
    openssl pkeyutl -verify -pubin -inkey "$WORK/release-key.pem" -rawin \
      -in "$WORK/$SUMS_NAME" -sigfile "$WORK/sums.sig" >/dev/null 2>&1 ||
      die "the release's signature does not match the release key. Nothing was installed. Tell the maker."
    say "The release is signed with the release key."
  fi
  EXPECTED="$(awk -v n="$ZIP_NAME" '{f=$2; sub(/^\*/, "", f); if (f == n) {print $1; exit}}' "$WORK/$SUMS_NAME")"
  [ -n "$EXPECTED" ] || die "$SUMS_NAME has no line for $ZIP_NAME, so the download cannot be checked. Nothing was installed."
  ACTUAL="$(sha256sum "$WORK/$ZIP_NAME" | awk '{print $1}')"
  [ "$EXPECTED" = "$ACTUAL" ] ||
    die "the download does not match its checksum (expected $EXPECTED, got $ACTUAL). Nothing was installed. Run it again; if it keeps happening, tell the maker."
  say "The download matches its checksum."
fi

# ---- 4. the user ---------------------------------------------------------------------------------
step "Make the app user"
if done_before "useradd --system --home-dir $APP_REAL --shell /usr/sbin/nologin --user-group $SERVICE_USER" id -u "$SERVICE_USER"; then
  say "The user $SERVICE_USER is there."
else
  sys useradd --system --home-dir "$APP_REAL" --shell /usr/sbin/nologin --user-group "$SERVICE_USER"
  CHANGED=$((CHANGED + 1))
fi

# ---- 5. the program --------------------------------------------------------------------------------
step "Install the program"
if [ "$NEED_PROGRAM" = 0 ]; then
  say "The program is in $APP_REAL."
elif [ "$DRY" = 1 ]; then
  say "would unpack the zip into $APP_REAL (data and backups there are never touched), mode 700"
else
  if [ -n "${KICHI_NO_UNZIP:-}" ] || ! command -v unzip >/dev/null 2>&1; then
    sys apt-get update
    sys apt-get install -y unzip
  fi
  mkdir -p "$WORK/unpacked"
  if [ "$REINSTALL" = 1 ] && done_before "systemctl start kichicreator" systemctl is-active --quiet kichicreator; then
    sys systemctl stop kichicreator
  fi
  unzip -q "$WORK/$ZIP_NAME" -d "$WORK/unpacked"
  TOP="$(find "$WORK/unpacked" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  [ -n "$TOP" ] && [ -f "$TOP/kichicreator-server" ] || die "the zip does not hold the program. Nothing was installed."
  mkdir -p "$APP"
  chmod 700 "$APP"
  # Only the program folders and files are replaced; data/ and backups/ are never touched.
  rm -rf "${APP:?}/app" "${APP:?}/node" "${APP:?}/app.previous" "${APP:?}/node.previous" "${APP:?}/update"
  cp -a "$TOP"/. "$APP"/
  chmod 755 "$APP/kichicreator-server"
  say "changed: $APP/kichicreator-server"
  CHANGED=$((CHANGED + 1))
  RESTART_NEEDED=1
fi
if [ "$DRY" = 0 ]; then
  mkdir -p "$APP"
  chmod 700 "$APP"
  sys chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_REAL"
fi
SITE="$ROOT$SITE_REAL"
if [ "$DRY" = 0 ]; then
  mkdir -p "$SITE"
  chmod 755 "$SITE"
  sys chown "$SERVICE_USER:$SERVICE_USER" "$SITE_REAL"
fi

# ---- 6. the first settings -------------------------------------------------------------------------
step "Write the first settings"
GAME_URL="https://$DOMAIN"
WANTED="staffEmail=$EMAIL
publicUrl=$GAME_URL
website=true
tunnel=true
gamePort=$GAME_PORT"
if [ "$DRY" = 1 ]; then
  say "would write: the editor admin $EMAIL, the public address https://$DOMAIN, the website on, the players' port $GAME_PORT, Caddy as the proxy"
elif [ -f "$MARKER" ] && [ "$(cat "$MARKER")" = "$WANTED" ]; then
  say "The settings are as asked. (Changes you made in the control panel are kept.)"
else
  as_app_user() {
    if [ "$SCRATCH" = 1 ]; then "$@"; else runuser -u "$SERVICE_USER" -- env HOME="$APP_REAL" "$@" </dev/null; fi
  }
  SETS=()
  while IFS= read -r pair; do SETS+=(--set "$pair"); done <<<"$WANTED"
  if ! SET_OUT="$(as_app_user "$APP/kichicreator-server" --no-open --settings-only "${SETS[@]}" 2>&1)"; then
    say "$SET_OUT"
    die "the app could not save its first settings (its reason is above). See docs/vps.md if it keeps happening."
  fi
  printf '%s\n' "$WANTED" >"$MARKER"
  chmod 600 "$MARKER"
  [ "$SCRATCH" = 1 ] || chown "$SERVICE_USER:$SERVICE_USER" "$MARKER"
  say "changed: the settings (editor admin $EMAIL, address https://$DOMAIN, website on, port $GAME_PORT)"
  CHANGED=$((CHANGED + 1))
  RESTART_NEEDED=1
fi

# ---- 7. Caddy --------------------------------------------------------------------------------------
step "Install Caddy"
CADDY_LINE="deb [signed-by=/usr/share/keyrings/caddy-stable-archive-keyring.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main"
if done_before "apt-get install -y caddy" command -v caddy; then
  say "Caddy is installed."
elif [ "$DRY" = 1 ]; then
  say "would add Caddy's signed apt repository and run: apt-get install -y caddy"
else
  sys apt-get update
  sys apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gpg
  if [ "$SCRATCH" = 1 ]; then
    mkdir -p "$(dirname "$CADDY_KEY")"
    log_action "curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg"
  else
    curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o "$CADDY_KEY"
    chmod 644 "$CADDY_KEY"
  fi
  put_file "$CADDY_LIST" 644 "$CADDY_LINE" || true
  sys apt-get update
  sys apt-get install -y caddy
  CHANGED=$((CHANGED + 1))
fi

step "Write the Caddyfile"
UPSTREAM_PORT="$GAME_PORT"
# What both Caddyfiles do for the site: compress, and hold a request while the app restarts.
PROXY_BODY="	encode zstd gzip

	# The website's own pages stay up while the app restarts (an update): when the app does not
	# answer, they come at once from the copy the app keeps (the home page says maintenance).
	@site path / /index.html /site/web/* /api/site/info /api/accounts/me
	handle @site {
		reverse_proxy 127.0.0.1:$UPSTREAM_PORT 127.0.0.1:$SITE_PORT {
			lb_policy first
			lb_try_duration 2s
			lb_try_interval 250ms
			fail_duration 10s
		}
	}

	# The rest (the game, the editor, sign-in): while the app restarts its port is closed for a few
	# seconds. Caddy holds the request and tries again every quarter of a second for up to a minute,
	# so a visitor waits a moment and sees no error.
	handle {
		reverse_proxy 127.0.0.1:$UPSTREAM_PORT {
			lb_try_duration 60s
			lb_try_interval 250ms
		}
	}

	# If the hold runs out, a small page says so and tries again by itself.
	handle_errors {
		@restarting expression \`{err.status_code} in [502, 503, 504]\`
		handle @restarting {
			header Content-Type \"text/html; charset=utf-8\"
			header Cache-Control \"no-store\"
			header Retry-After \"5\"
			respond <<HTML
				<!doctype html>
				<html lang=\"en\"><head><meta charset=\"utf-8\">
				<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">
				<meta name=\"color-scheme\" content=\"light dark\">
				<meta http-equiv=\"refresh\" content=\"4\">
				<title>The server is restarting</title></head>
				<body style=\"margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;box-sizing:border-box;background:Canvas;color:CanvasText;font:16px/1.55 system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif\">
				<main style=\"max-width:30rem;width:100%;box-sizing:border-box;border:1px solid GrayText;border-top:4px solid #e7c35a;border-radius:8px;padding:24px;text-align:center\">
				<h1 style=\"font-size:1.4rem;line-height:1.25;margin:.4em 0\">The server is restarting</h1>
				<p>It will be back in a moment. This page tries again by itself.</p>
				</main></body></html>
				HTML 503
		}
	}
"
CADDY_CONF="{
	email $EMAIL
}

$DOMAIN {
$PROXY_BODY}

www.$DOMAIN {
	redir https://$DOMAIN{uri} permanent
}

# The website's copy, on this machine only (the firewall keeps the port closed).
http://127.0.0.1:$SITE_PORT {
	bind 127.0.0.1
	root * $SITE_REAL/live
	rewrite /api/site/info /info.json
	header Cache-Control \"no-store\"
	file_server
}"
CADDY_CHANGED=0
if [ ! -f "$CADDYFILE" ] || [ "$(cat "$CADDYFILE")" != "$CADDY_CONF" ]; then
  # The new file is checked by Caddy itself before it takes the place of the old one.
  if [ "$DRY" = 0 ]; then
    mkdir -p "$(dirname "$CADDYFILE")"
    printf '%s\n' "$CADDY_CONF" >"$CADDYFILE.candidate"
    sys caddy validate --config /etc/caddy/Caddyfile.candidate --adapter caddyfile ||
      { rm -f "$CADDYFILE.candidate"; die "Caddy does not accept the new Caddyfile. Nothing was changed."; }
    rm -f "$CADDYFILE.candidate"
  fi
fi
put_file "$CADDYFILE" 644 "$CADDY_CONF" && CADDY_CHANGED=1
if [ "$CADDY_CHANGED" = 0 ]; then say "The Caddyfile is as it should be."; fi
if [ "$DRY" = 1 ]; then say "would run: caddy validate, then systemctl reload caddy (only if the Caddyfile changed)"; fi
if [ "$DRY" = 0 ]; then
  # Every run: the file in place must be one Caddy accepts, and Caddy must be running it.
  sys caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile ||
    die "Caddy does not accept /etc/caddy/Caddyfile. See the lines above."
  # A reload closes players' open connections, so it happens only when the file changed.
  if [ "$CADDY_CHANGED" = 1 ] && done_before "systemctl start caddy" systemctl is-active --quiet caddy; then
    sys systemctl reload caddy
  fi
fi
if ! done_before "systemctl enable caddy" systemctl is-enabled --quiet caddy; then
  sys systemctl enable caddy
fi
if ! done_before "systemctl start caddy" systemctl is-active --quiet caddy; then
  sys systemctl start caddy
fi

# ---- 8. the firewall -------------------------------------------------------------------------------
step "Set up the firewall"
if [ "$DRY" = 0 ] && ! done_before "apt-get install -y ufw" command -v ufw; then
  sys apt-get install -y ufw
fi
sys ufw default deny incoming
sys ufw default allow outgoing
for port in $SSH_PORT; do sys ufw allow "$port/tcp"; done
sys ufw allow 80/tcp
sys ufw allow 443
if [ "$DRY" = 1 ]; then
  say "would run: ufw --force enable (only SSH $SSH_PORT, 80 and 443 are open; the control panel stays on 127.0.0.1)"
elif ! done_before "ufw --force enable" sh -c 'ufw status | grep -q "^Status: active"'; then
  sys ufw --force enable
  CHANGED=$((CHANGED + 1))
fi

# ---- 9. security upgrades --------------------------------------------------------------------------
step "Turn on security upgrades"
if [ "$DRY" = 0 ] && ! done_before "apt-get install -y unattended-upgrades" dpkg -s unattended-upgrades; then
  sys apt-get install -y unattended-upgrades
  CHANGED=$((CHANGED + 1))
fi
put_file "$AUTO_UPGRADES" 644 'APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";' || true
if [ "$DRY" = 1 ]; then say "would run: apt-get install -y unattended-upgrades"; fi

# ---- 10. the service -------------------------------------------------------------------------------
step "Install the service"
UNIT_USER="User=$SERVICE_USER
Group=$SERVICE_USER"
UNIT_HARDEN="ProtectSystem=strict"
# The install is hardened.
UNIT_SAFE1="NoNewPrivileges=true
"
UNIT_SAFE2="ProtectHome=true
PrivateTmp=true
ProtectControlGroups=true
ProtectKernelModules=true
ProtectKernelTunables=true
RestrictSUIDSGID=true
LockPersonality=true
"
UNIT_TEXT="[Unit]
Description=KichiCreator Server (the game, its website and its database)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
$UNIT_USER
WorkingDirectory=$APP_REAL
Environment=HOME=$APP_REAL
# Where the app keeps the website's copy for Caddy (OG6).
Environment=KICHI_SITE_MIRROR=$SITE_REAL
# Caddy is the one proxy in front (security audit, 19 November): the players' own addresses come
# from its X-Forwarded-For, so sign-in lockouts and connection limits are per player.
Environment=TRUST_PROXY=1
# The launcher keeps the app running and swaps the program folders for Update and Go back.
ExecStart=$APP_REAL/kichicreator-server --no-open --launch --panel-port 7778
# Comes back after a crash; stays stopped when you stop it (systemctl stop, or Shutdown in the panel).
Restart=on-failure
RestartSec=3
# Only the launcher gets SIGTERM; it passes it to the manager, which stops the game first and then the
# database. The rest are killed only after TimeoutStopSec.
KillMode=mixed
TimeoutStopSec=120
${UNIT_SAFE1}$UNIT_HARDEN
${UNIT_SAFE2}ReadWritePaths=$APP_REAL $SITE_REAL

[Install]
WantedBy=multi-user.target"
if put_file "$UNIT" 644 "$UNIT_TEXT"; then
  RESTART_NEEDED=1
  sys systemctl daemon-reload
fi
if ! done_before "systemctl enable kichicreator" systemctl is-enabled --quiet kichicreator; then
  sys systemctl enable kichicreator
fi

# ---- 11. start -------------------------------------------------------------------------------------
step "Start the game"
if [ "$DRY" = 1 ]; then
  say "would run: systemctl start kichicreator (or restart it when something above changed)"
elif ! done_before "systemctl start kichicreator" systemctl is-active --quiet kichicreator; then
  sys systemctl start kichicreator
  CHANGED=$((CHANGED + 1))
elif [ "$RESTART_NEEDED" = 1 ]; then
  sys systemctl restart kichicreator
fi

say ""
if [ "$DRY" = 1 ]; then
  say "That was a dry run. Nothing was changed."
  exit 0
fi
if [ "$CHANGED" = 0 ]; then say "Nothing changed: everything was already as it should be."; fi
if [ "$ALREADY_INSTALLED" = 1 ]; then
  if [ "$NEED_PROGRAM" = 1 ] || [ "$CHANGED" != 0 ]; then say "Done. The server is updated and running; your data and your accounts stay as they were."
  else say "Done. The server is running as before; your data and your accounts stay as they were."; fi
  say "Sign in at https://$DOMAIN as before; the editor is at https://$DOMAIN/editor/."
  say "To watch it: journalctl -u kichicreator -f      To see its state: systemctl status kichicreator"
  exit 0
fi
say "Done. The first start makes the database and the world and takes a few minutes."
say "Sign in at https://$DOMAIN : sign up with $EMAIL AT ONCE, before you share the address (the first to sign up with it becomes the editor admin),"
say "then open the editor at https://$DOMAIN/editor/ and press Set up two-step sign-in. See docs/vps.md."
say "To watch it: journalctl -u kichicreator -f      To see its state: systemctl status kichicreator"
}

main "$@"
