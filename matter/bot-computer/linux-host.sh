#!/usr/bin/env bash
# Bootstrap a checkout before its dependencies exist. The upstream service installer
# downloads a release runtime, which would replace this fork's server.
set -euo pipefail

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

usage="Usage: $0 --dry-run | install | remove"
[[ $# == 1 ]] || fail "$usage"
action=$1
service=matter-bot-host.service
unit_dir=${XDG_CONFIG_HOME:-"$HOME/.config"}/systemd/user
unit=$unit_dir/$service
marker='# Installed by matter/bot-computer/linux-host.sh'

case "$action" in
  --dry-run) ;;
  install|remove)
    [[ $(uname -s) == Linux && $EUID != 0 ]] || fail 'Use a regular Linux account with a systemd user session.'
    [[ $unit_dir == /* ]] || fail 'Use an absolute XDG_CONFIG_HOME.'
    [[ ! -L $unit ]] || fail "Refusing to change a symlink at $unit."
    systemctl --user show-environment >/dev/null || fail 'Log in as the service user and check systemctl --user status.'
    ;;
  *) fail "$usage" ;;
esac

if [[ $action == remove ]]; then
  [[ -e $unit ]] || exit 0
  [[ -f $unit && $(head -n 1 "$unit") == "$marker" ]] || fail "Unrecognized unit at $unit. Leaving it alone."
  systemctl --user disable --now "$service"
  rm -- "$unit"
  systemctl --user daemon-reload
  exit 0
fi

cd -- "$(dirname -- "$0")/../.."
checkout=$(pwd -P)
node=$(node -p process.execPath) || fail 'Put the Node version pinned in package.json on PATH.'

# Quote spaces, double systemd specifiers and refuse paths that could change the command.
case "$node$checkout" in
  *[[:cntrl:]]*|*\"*|*\'*|*\\*|*\$*) fail 'Use paths without quotes, backslashes, dollar signs or control characters.' ;;
esac
node=${node//%/%%}
checkout=${checkout//%/%%}

render_unit() {
  cat <<EOF
$marker
[Unit]
Description=Matter bot host

[Service]
Type=exec
WorkingDirectory=%h
UMask=0077
NoNewPrivileges=yes
Environment="PATH=${node%/*}:%h/.local/bin:/usr/local/bin:/usr/bin:/bin"
Environment=T3CODE_HOME=%h/.local/share/matter-bot-host
Environment=T3CODE_LAN=false T3CODE_TAILSCALE_SERVE=false
UnsetEnvironment=VITE_DEV_SERVER_URL T3CODE_DEV_AUTH_TOKEN T3CODE_BOOTSTRAP_FD
ExecStart="$node" "$checkout/apps/server/dist/bin.mjs" serve --mode web --host 127.0.0.1 --port 3774
# Foreground serve prints a one-time pairing credential on stdout.
StandardOutput=null
StandardError=journal
KillMode=mixed
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
EOF
}

if [[ $action == --dry-run ]]; then
  printf 'Would run vp i --frozen-lockfile and vp run --filter t3 build, then enable and start %s\n' "$unit" >&2
  render_unit
  exit 0
fi

[[ ! -e $unit ]] || fail "$unit already exists. Remove the old service before reinstalling."
[[ $(loginctl show-user "$EUID" --property=Linger --value) == yes ]] ||
  fail 'Lingering is required for boot and logout. Ask the host administrator to enable it for this user.'
required_node=$(node -p 'require("./package.json").engines.node')
[[ $(node --version) == "v$required_node" ]] || fail "Select Node $required_node with vp env use $required_node."

vp i --frozen-lockfile
vp run --filter t3 build
[[ -s apps/server/dist/bin.mjs && -s apps/server/dist/client/index.html ]] ||
  fail 'Missing the built server or web client.'
LC_ALL=C grep -Fq '/api/mattr/native-bots' apps/server/dist/*.mjs ||
  fail 'The built server is missing Matter Bots. Check that you built the Matter fork.'

umask 077
mkdir -p -- "$unit_dir"
(set -o noclobber; render_unit > "$unit")
systemctl --user daemon-reload
systemctl --user enable --now "$service"
