#!/usr/bin/env bash
# Bootstrap a checkout before its dependencies exist. The upstream service installer
# downloads a release runtime, which would replace this fork's server.
set -euo pipefail

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

usage="Usage: $0 --dry-run | check [--host-only|--apps] | install | remove"
action=${1:-}
case "$action" in
  check) [[ $# == 1 || ( $# == 2 && ( $2 == --host-only || $2 == --apps ) ) ]] || fail "$usage" ;;
  --dry-run|install|remove) [[ $# == 1 ]] || fail "$usage" ;;
  *) fail "$usage" ;;
esac

service=matter-bot-host.service
unit_dir=${XDG_CONFIG_HOME:-"$HOME/.config"}/systemd/user
unit=$unit_dir/$service
marker='# Installed by matter/bot-computer/linux-host.sh'
state=$HOME/.local/share/matter-bot-host/userdata

manager() {
  systemctl --user show --property=Version --value >/dev/null 2>&1
}

fragment() {
  systemctl --user show "$service" --property=FragmentPath --value
}

verify_unit_path() {
  local loaded
  loaded=$(fragment) || fail "Could not determine which $service systemd has loaded."
  [[ -z $loaded || $loaded -ef $unit ]] || fail "Another unit is loaded for $service. Leaving it alone."
}

managed_unit() {
  [[ ! -L $unit && -f $unit && $(head -n 1 "$unit") == "$marker" ]]
}

if [[ $action != --dry-run ]]; then
  [[ $(uname -s) == Linux && $EUID != 0 ]] || fail 'Use a regular Linux account with a systemd user session.'
  [[ $unit_dir == /* ]] || fail 'Use an absolute XDG_CONFIG_HOME.'
fi

if [[ $action == remove ]]; then
  [[ -e $unit || -L $unit ]] || exit 0
  managed_unit || fail "Unrecognized unit or symlink at $unit. Leaving it alone."
  manager || fail 'Log in as the service user and check systemctl --user status.'
  verify_unit_path
  systemctl --user disable --now "$service"
  rm -- "$unit"
  systemctl --user daemon-reload
  exit 0
fi

cd -- "$(dirname -- "$0")/../.."
checkout=$(pwd -P)

# Quote spaces, double systemd specifiers and refuse paths that could change the command.
resolve_node() {
  node=$(node -p process.execPath 2>/dev/null) || return 1
  [[ $node == /* && -x $node ]] || return 1
  case "$node$checkout" in
    *[[:cntrl:]]*|*\"*|*\'*|*\\*|*\$*) fail 'Use paths without quotes, backslashes, dollar signs or control characters.' ;;
  esac
}

render_unit() {
  local node=${node//%/%%} checkout=${checkout//%/%%}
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
  resolve_node || fail 'Put the Node version pinned in package.json on PATH.'
  printf 'A fresh install would run vp i --frozen-lockfile and vp run --filter t3 build, then enable and start %s\n' "$unit" >&2
  render_unit
  exit 0
fi

problems=0
problem() {
  printf 'FAIL  %s\n' "$*"
  problems=$((problems + 1))
}

check_build() {
  if [[ ! -s apps/server/dist/bin.mjs || ! -s apps/server/dist/client/index.html ]]; then
    problem 'Missing built server or web client. Follow the rebuild steps in the guide.'
  elif ! LC_ALL=C grep -Fqs '/api/mattr/native-bots' apps/server/dist/*.mjs; then
    problem 'Missing Matter Bots in the server build. Rebuild from the Matter fork.'
  fi
}

check_directory() {
  local path=$1
  if [[ -e $path || -L $path ]]; then
    [[ ! -L $path && -d $path && -O $path && -r $path && -w $path && -x $path ]] ||
      problem "Check ownership and write access to $path. Use a real directory."
  fi
}

# Check the service's own published endpoint before sending a request. Never follow
# an origin from disk, inherit a proxy, or print response or runtime file contents.
responding() {
  local pid
  pid=$(systemctl --user show "$service" --property=MainPID --value) || return 1
  [[ $pid =~ ^[1-9][0-9]*$ && ! -L $state && -f $state/server-runtime.json && ! -L $state/server-runtime.json &&
     -f $state/environment-id && ! -L $state/environment-id ]] || return 1
  NODE_USE_ENV_PROXY=0 "$node" -e '
    const { readFileSync } = require("node:fs");
    const [dir, pid] = process.argv.slice(1);
    const runtime = JSON.parse(readFileSync(dir + "/server-runtime.json", "utf8"));
    const id = readFileSync(dir + "/environment-id", "utf8").trim();
    if (!id || runtime.pid !== Number(pid) || runtime.host !== "127.0.0.1" ||
        runtime.origin !== "http://127.0.0.1:3774" || runtime.port !== 3774) process.exit(1);
    setTimeout(() => process.exit(1), 3000);
    require("node:http").get("http://127.0.0.1:3774/.well-known/t3/environment",
      { agent: false }, response => {
        if (response.statusCode !== 200) process.exit(1);
        let body = "";
        response.setEncoding("utf8");
        response.on("data", chunk => {
          body += chunk;
          if (body.length > 65536) process.exit(1);
        });
        response.on("end", () => {
          const descriptor = JSON.parse(body);
          process.exit(descriptor.environmentId === id && descriptor.platform?.os === "linux" ? 0 : 1);
        });
      }).on("error", () => process.exit(1));
  ' "$state" "$pid" 2>/dev/null
}

check_service() {
  if ! manager; then
    problem 'Check systemctl --user status in a login session for the service account.'
    return
  fi
  if [[ ! -e $unit && ! -L $unit ]]; then
    problem "Missing $unit. Run install."
    return
  fi
  if ! managed_unit; then
    problem "Unrecognized unit or symlink at $unit. Inspect it before making changes."
    return
  fi
  if [[ -n $node ]] && ! render_unit | cmp -s - "$unit"; then
    problem 'Unit differs from --dry-run. Verify the checkout and Node path before reinstalling.'
  fi
  if [[ ! $(fragment) -ef $unit || $(systemctl --user show "$service" --property=NeedDaemonReload --value) != no ]]; then
    problem "Check the loaded unit path and run systemctl --user daemon-reload."
    return
  fi
  [[ $(systemctl --user is-enabled "$service" 2>/dev/null) == enabled ]] ||
    problem "Not enabled at boot. Run systemctl --user enable $service."
  if ! systemctl --user is-active --quiet "$service"; then
    problem "Inactive. Check journalctl --user -u $service before starting it."
  elif [[ -n $node ]] && ! responding; then
    problem "No matching Matter environment at 127.0.0.1:3774. Check journalctl --user -u $service."
  fi
}

check_browser() {
  local helper path chrome=/opt/matter-bot-chrome
  for helper in python3 Xvfb openbox x11vnc websockify; do
    [[ -f /usr/bin/$helper && -x /usr/bin/$helper ]] || problem "Missing executable /usr/bin/$helper."
  done
  [[ -f /usr/share/novnc/core/rfb.js && -s /usr/share/novnc/core/rfb.js && -r /usr/share/novnc/core/rfb.js ]] ||
    problem 'Install noVNC with readable /usr/share/novnc/core/rfb.js.'
  [[ -f $chrome/chrome && -x $chrome/chrome && -s $chrome/chrome &&
     -s $chrome/resources.pak && -s $chrome/icudtl.dat && -d $chrome/locales ]] ||
    problem "Install the full Chrome for Testing distribution at $chrome/chrome."
  if [[ ! -f $chrome/display.py ]] || ! cmp -s matter/bot-computer/display.py "$chrome/display.py"; then
    problem "Install the current matter/bot-computer/display.py at $chrome/display.py."
  fi
  for path in "$chrome" "$chrome/chrome" "$chrome/display.py"; do
    if [[ -e $path && ( -L $path || -w $path || $(stat -c %u "$path") != 0 ) ]]; then
      problem "Have the administrator make $path root-owned and read-only to this user."
    fi
  done
  [[ -s apps/server/node_modules/playwright-core/package.json ]] ||
    problem 'Restore the checkout dependencies with vp i --frozen-lockfile while stopped.'
  check_directory "$state/server-browser"
  check_directory "$state/server-browser/bot-profiles"
}

check_apps() {
  local helper path=/opt/matter-bot-chrome/apps.py
  for helper in bwrap scrot xdotool tint2 thunar mousepad galculator xsetroot dbus-run-session; do
    [[ -f /usr/bin/$helper && -x /usr/bin/$helper ]] || problem "Missing executable /usr/bin/$helper."
  done
  if [[ ! -f $path || -L $path || -w $path || $(stat -c %u "$path") != 0 ]] ||
      ! cmp -s matter/bot-computer/apps.py "$path"; then
    problem "Install the current matter/bot-computer/apps.py at $path as root."
  fi
  if [[ -x /usr/bin/bwrap ]] && ! /usr/bin/bwrap --help 2>&1 | grep -q -- --disable-userns; then
    problem "The desktop needs bubblewrap with --disable-userns."
  fi
  check_directory "$state/matter-bot-desktops"
}

# Keep the diagnostic usable before the package manager or dependencies are installed.
if [[ $action == check ]]; then
  printf 'Matter bot host\n'
  unset NODE_OPTIONS NODE_COMPILE_CACHE NODE_V8_COVERAGE NODE_USE_ENV_PROXY
fi
for tool in git vp; do
  if ! command -v "$tool" >/dev/null; then
    if [[ $action == install && ! -e $unit ]]; then
      problem "Install $tool and put it on PATH."
    else
      printf 'WARN  Install %s before rebuilding.\n' "$tool"
    fi
  fi
done
if ! resolve_node; then
  node=
  problem 'Put the Node version pinned in package.json on PATH.'
elif ! required_node=$("$node" -p 'require("./package.json").engines.node' 2>/dev/null); then
  problem 'Cannot read the Node version from the Matter checkout. Check package.json.'
elif [[ $("$node" --version) != "v$required_node" ]]; then
  problem "Select Node $required_node with vp env use $required_node."
fi
[[ $(loginctl show-user "$EUID" --property=Linger --value 2>/dev/null) == yes ]] ||
  problem 'Check loginctl. Ask the administrator to enable lingering for this account.'
check_directory "${state%/*}"
check_directory "$state"
check_directory "$state/matter-bots"

if [[ $action == check ]]; then
  check_service
  check_build
  [[ -d $state ]] || problem "Missing $state. Check that the service has started."
  if (( problems == 0 )); then printf 'OK    Host enabled and responding on 127.0.0.1:3774.\n'; fi
  if [[ ${2:-} != --host-only ]]; then
    printf 'Headed browser\n'
    previous=$problems
    check_browser
    if (( problems == previous )); then printf 'OK    Browser files installed. Launch not tested.\n'; fi
  fi
  if [[ ${2:-} == --apps ]]; then
    printf 'Offline desktop apps\n'
    previous=$problems
    check_apps
    if (( problems == previous )); then printf 'OK    Desktop files installed. Launch not tested.\n'; fi
  fi
  (( problems == 0 )) || fail "Found $problems issue(s). See matter/bot-computer/README.md."
  exit 0
fi

manager || problem 'Check systemctl --user status in a login session for the service account.'
(( problems == 0 )) || fail 'Resolve the host prerequisites before installing.'
verify_unit_path
fresh=false
if [[ -e $unit || -L $unit ]]; then
  if ! managed_unit || ! render_unit | cmp -s - "$unit"; then
    fail "Refusing to replace $unit. Inspect it and the --dry-run output."
  fi
  printf 'Existing managed unit. Reusing the build without changing running files.\n'
else
  fresh=true
  vp i --frozen-lockfile
  vp run --filter t3 build
fi
check_build
(( problems == 0 )) || fail 'Restore the checkout and build before starting the service.'

if [[ $fresh == true ]]; then
  umask 077
  mkdir -p -- "$unit_dir"
  [[ ! -e $unit && ! -L $unit ]] || fail "$unit appeared during the build. Leaving it alone."
  (set -o noclobber; render_unit > "$unit")
fi
systemctl --user daemon-reload
[[ $(fragment) -ef $unit ]] || fail "systemd did not load $unit. Check XDG_CONFIG_HOME."
systemctl --user enable --now "$service" || fail 'Check the user service and retry install to resume.'
[[ $(systemctl --user is-enabled "$service") == enabled ]] || fail "Could not enable $service persistently."
for ((attempt=0; attempt<15; attempt++)); do
  if responding; then
    printf 'Matter is responding on 127.0.0.1:3774. See matter/bot-computer/README.md for pairing.\n'
    exit 0
  fi
  sleep 1
done
fail "Service enabled but not ready. Run $0 check --host-only and inspect journalctl --user -u $service."
