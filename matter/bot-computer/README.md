# Bot computer host

## Run bots on Linux

Use a dedicated, non-root account on a Linux machine that stays awake. Install Git, [Vite+](../../docs/operations/00_development.md#first-checkout) and the Node version pinned in the root `package.json`. Use a trusted checkout of **Matter** in a permanent directory. The upstream `t3 service install` downloads a release without Matter Bots.

The account needs a systemd user session and lingering for startup at boot and after logout. Check with `loginctl show-user "$(id -u)" --property=Linger`. If needed, ask the host administrator to run `loginctl enable-linger USER` for this account. The installer checks this setting and never changes it.

From the checkout root, run `matter/bot-computer/linux-host.sh --dry-run` to print the unit without building, writing files or contacting systemd. When ready, install and check the local server.

```sh
matter/bot-computer/linux-host.sh install
systemctl --user --no-pager status matter-bot-host.service
curl --fail --retry 5 --retry-connrefused http://127.0.0.1:3774/.well-known/t3/environment
```

Install runs `vp i --frozen-lockfile` and `vp run --filter t3 build`, checks the server and web client, then enables and starts the user service. Keep the checkout, its dependencies and that Node installation in place. The service restarts on exit and listens only on `127.0.0.1:3774`. It sets up no network sharing.

## Connect and create a bot

For a remote host, first open a private forward from your computer with `ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3774:127.0.0.1:3774 USER@HOST`. Keep it open while connected. On the Linux host, run this in the checkout as the service user.

```sh
node apps/server/dist/bin.mjs pair --base-dir "$HOME/.local/share/matter-bot-host"
```

Paste the private one-time URL into **Add environment** in Matter, or open it in a browser. On that environment, enable **Matter Bots** under **Settings → Add-ons**, install and sign in to a provider as the Linux user, and choose this computer when creating the bot. Existing bots stay on their original host. Closing the client or the SSH forward leaves routines running on Linux.

## Manage the service

| Task                              | Command                                            |
| --------------------------------- | -------------------------------------------------- |
| Check errors                      | `journalctl --user -u matter-bot-host.service`     |
| Stop until the next start or boot | `systemctl --user stop matter-bot-host.service`    |
| Start                             | `systemctl --user start matter-bot-host.service`   |
| Restart                           | `systemctl --user restart matter-bot-host.service` |
| Stop, disable and remove the unit | `matter/bot-computer/linux-host.sh remove`         |

Removal keeps the checkout and `~/.local/share/matter-bot-host/`, including `userdata/` with chats, secrets and browser profiles. To update, finish active runs, remove the unit, back up that directory, update the checkout and run `install` again. If lingering was enabled solely for this service, the administrator can undo it with `loginctl disable-linger USER` after removal.

## Optional browser setup

Matter runs a separate X display and a sandboxed, headed Chromium for each active bot on Linux. The Matter service account needs a writable state directory. Install the desktop dependencies on Ubuntu with `sudo apt-get install xvfb xauth x11vnc openbox websockify novnc`. The web client modules must be present under `/usr/share/novnc/core`.

Install the full Chrome for Testing distribution for the host architecture under `/opt/matter-bot-chrome`, with the executable at `/opt/matter-bot-chrome/chrome`. Use the release corresponding to the server's Playwright browser and verify the official archive before extracting. The tested Oracle ARM64 host uses version 158.0.8127.88. Install the display supervisor alongside the executable from the checkout.

```sh
sudo install -o root -g root -m 0755 matter/bot-computer/display.py /opt/matter-bot-chrome/display.py
```

On Ubuntu hosts that restrict unprivileged user namespaces, load a profile for the root-owned executable to allow the Chromium sandbox. The tested profile in `/etc/apparmor.d/matter-bot-chrome` is below.

```
abi <abi/4.0>,
include <tunables/global>
profile matter-bot-chrome /opt/matter-bot-chrome/chrome flags=(unconfined) {
  userns,
}
```

Load it with `sudo apparmor_parser -r /etc/apparmor.d/matter-bot-chrome`. Matter starts the display on demand and closes it after five minutes without viewers or browser actions. The X server and VNC servers use Unix sockets. Websockify accepts only loopback traffic, and the client reaches it with a Matter media ticket. Back up the server state directory to preserve profiles and control ownership.

Enable Matter Bots and grant the bot Browser access. For Mac egress, enable Matter Bots and Linked Environments on the Mac, link the bot host to that Mac with full access, then select the Mac under **Route traffic through** on the bot's Computer panel. The route applies to the selected profile's public web connections on ports 80 and 443. Selecting **Bot host** restores direct access.

Before the first launch of an existing named profile, the host operator can verify its owner and record its old handle in `server-browser/legacy-bot-owners/<immutable-bot-id>` under the private state directory. Matter then moves the closed profile into the ID-based directory. A profile without a verified binding stays in place and the bot starts with a fresh profile.
