# Matter bot computer on Linux

## Check an existing host

Log in as the Linux account that runs Matter. From its permanent Matter checkout, run

```sh
matter/bot-computer/linux-host.sh check
```

The command checks both the always-on service and the optional headed browser. It exits **0** when both sections pass and **1** on failure. For a host that runs bots without a browser, use `check --host-only`. A warning about Git or Vite+ affects the next rebuild only.

- **Host** checks the pinned Node runtime, built Matter server and web app, state directory permissions, lingering, the installed user unit and its enabled and running states. Before requesting the public environment descriptor on `127.0.0.1:3774`, it matches the service PID and loopback address to Matter’s runtime record. It checks the returned environment ID against this installation.
- **Headed browser** checks the files Matter uses, including the deployed copy of the display supervisor. It cannot confirm that Chrome starts, that its libraries and sandbox work, or that a bot has Browser access.

The check writes no files, runs no installers and makes no service changes. It never starts a display, opens a profile, reads credentials, prints the descriptor or creates a pairing link. Run it again after repairs and after the next reboot. A successful check describes this moment. Matter measures uptime separately.

## Set up the host

Use a dedicated non-root account on a Linux machine that stays awake. Install Git, [Vite+](../../docs/operations/00_development.md#first-checkout) and the Node version in the checkout’s root `package.json`. Keep this trusted **Matter** checkout, its dependencies and the selected Node installation in place. The upstream `t3 service install` downloads a release without Matter Bots.

1. Log in directly as the service user. Confirm that `systemctl --user status` works and `loginctl show-user "$(id -u)" --property=Linger` reports `Linger=yes`. If needed, have the administrator run `loginctl enable-linger USER` with the account name. Lingering keeps the user manager running after logout and starts it at boot.
2. From the checkout root, inspect the proposed unit with `matter/bot-computer/linux-host.sh --dry-run`. This prints the unit without building, writing files or contacting systemd.
3. Start the host and verify it.

```sh
matter/bot-computer/linux-host.sh install
matter/bot-computer/linux-host.sh check --host-only
```

A fresh install runs `vp i --frozen-lockfile` and `vp run --filter t3 build`, checks for Matter Bots and the web client, then enables and starts `matter-bot-host.service`. It waits for a matching local environment. The service restarts on exit, listens only on `127.0.0.1:3774` and sets up no sharing. It stores data under `~/.local/share/matter-bot-host/userdata/`.

## Connect and create a bot

For a remote machine, open a private forward **on your computer**. Substitute the Linux account and host. Keep it open while connected.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3774:127.0.0.1:3774 USER@HOST
```

**On the Linux host**, run the following from the checkout as the service user. Keep the one-time URL private.

```sh
node apps/server/dist/bin.mjs pair --base-dir "$HOME/.local/share/matter-bot-host"
```

Paste the URL into **Add environment** in Matter, or open it in a browser on the forwarded computer. Enable **Settings → Bots and add-ons → Matter Bots** on this environment. Install and sign in to a provider as the Linux user. The service’s PATH includes the selected Node directory, `~/.local/bin`, `/usr/local/bin`, `/usr/bin` and `/bin`. Once it is connected, new bots default to this host on every client when it reads as a cloud machine (any virtual machine does) or as a server measured always-on; set its environment icon to Cloud for other hardware. Settings → Add-ons → Matter Bots → Run bots on changes the default per device. Existing bots stay on their original host. Closing the client or forward leaves routines running on Linux.

## Install the optional browser

Matter starts a private X display and sandboxed, headed Chrome on demand for each active bot. Install the helpers on Ubuntu as an administrator.

```sh
sudo apt-get install python3 xvfb xauth x11vnc openbox websockify novnc
```

Matter expects the executables in `/usr/bin` and the noVNC web modules under `/usr/share/novnc/`, including `core/rfb.js`. From the built checkout, find the Chrome version expected by this copy of Playwright.

```sh
node -p 'require("./apps/server/node_modules/playwright-core/browsers.json").browsers.find(b => b.name === "chromium").browserVersion'
```

Use a verified Chrome for Testing archive for the host architecture and install its system libraries. As administrator, place the **contents** of the extracted distribution in `/opt/matter-bot-chrome/`, with `chrome`, `resources.pak`, `icudtl.dat` and `locales/` directly inside. Keep the complete distribution, including the other support files. The directory and files should be root-owned and unwritable by the service user. Install the supervisor from this checkout, repeating this step whenever it changes.

```sh
sudo install -o root -g root -m 0755 matter/bot-computer/display.py /opt/matter-bot-chrome/display.py
```

On Ubuntu hosts that restrict unprivileged user namespaces, have the administrator allow the sandbox for this root-owned executable. The tested profile in `/etc/apparmor.d/matter-bot-chrome` is

```
abi <abi/4.0>,
include <tunables/global>
profile matter-bot-chrome /opt/matter-bot-chrome/chrome flags=(unconfined) {
  userns,
}
```

Load it with `sudo apparmor_parser -r /etc/apparmor.d/matter-bot-chrome`. Keep Chromium sandboxing enabled.

Run `matter/bot-computer/linux-host.sh check` as the service user. Grant the bot **Browser** access and open its **Computer** panel to verify the live display. Use **Take control** to sign in and **Give back** to let the bot resume. Closing the viewer leaves a human hold in place. A browser with no viewers or activity sleeps after five minutes. Pending sign-ins get up to thirty minutes. X and VNC use Unix sockets. Websockify stays on loopback behind a Matter media ticket. No VNC port needs forwarding.

For Mac egress, enable Matter Bots and Linked Environments on the Mac, link the bot host to it with full access, then select the Mac under **Route traffic through**. This routes the profile’s public web connections on ports 80 and 443. Select **Bot host** to restore direct access.

## Install the optional offline desktop

Install the headed browser first. The optional apps need a Linux account with unprivileged user namespaces and a recent bubblewrap. The following packages were tested on Debian 13. As the administrator, install the helper from the same Matter revision as `display.py`.

```sh
sudo apt-get install bubblewrap dbus-x11 x11-xserver-utils scrot xdotool tint2 thunar mousepad galculator fonts-dejavu adwaita-icon-theme
sudo install -o root -g root -m 0644 matter/bot-computer/apps.py /opt/matter-bot-chrome/apps.py
```

For word processing and spreadsheets, add `libreoffice-writer` and `libreoffice-calc`. The terminal appears if `xfce4-terminal` is installed. Run `matter/bot-computer/linux-host.sh check --apps` as the service user. This checks installed files. Open a desktop to verify that user namespaces work under the service account.

1. In the bot’s settings, enable **Use the browser** and **Use desktop apps**. Each bot has a separate Documents folder.
2. Open **Computer** and choose **Wake computer** if needed. Switch between **Browser** and **Desktop apps**. Both views share the same control handoff. Apps work offline, including when the browser uses a linked Mac.
3. Save work in **Documents**. Use the **Documents** button to upload or download individual files in the top level of this folder. It accepts common text, spreadsheet, presentation, image and document formats up to 8 MB each. Rename a file before uploading a second copy. Existing files are preserved. On Mac and web, **Choose folder** lets you review up to 500 entries and copy up to 20 files per batch, 32 MB total. Only checked files are copied. The review skips subfolders, existing names, hidden files and some sensitive filenames. Check the contents yourself before copying. Later edits stay on the computer where you made them.
4. Give control back when done. After an hour without viewers or activity, the apps close and only Documents is kept. Sleeping the computer, revoking access, restarting the server or pausing the bot can also close open apps. Save before changing settings.

Back up `userdata/matter-bot-desktops` with the service data. The original files stay on the source when a bot moves. Between compatible Linux hosts you can copy selected top-level documents during the move, up to 8 MB each and 128 MB total. Save open files and put the computer to sleep first. The destination stays paused with desktop access off. This does not transfer open apps, project files or the browser profile.

## Recover and update

| Symptom                                        | Next step                                                                                                                                                                                                                                           |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install stopped after writing the unit         | Retry `matter/bot-computer/linux-host.sh install` from the same checkout with the same Node. An exact match reuses the build and resumes enabling and starting the service.                                                                         |
| Unit differs, points elsewhere or is a symlink | Compare `--dry-run` with the file under `${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/`. Verify the account, checkout and Node path. Leave an unrelated unit alone.                                                                               |
| Service stopped or endpoint failed             | Inspect `journalctl --user -u matter-bot-host.service -n 60 --no-pager` locally. Check for missing files, wrong state ownership or a port conflict. After fixing the cause, run `systemctl --user restart matter-bot-host.service` and check again. |
| Service runs only while logged in              | Check lingering and `systemctl --user is-enabled matter-bot-host.service`. Retry install to restore boot startup.                                                                                                                                   |
| Browser files pass but the viewer disconnects  | Check the Chrome architecture, shared libraries, AppArmor profile and browser grant. Verify the selected Mac is available or switch back to **Bot host**, then choose **Reconnect**.                                                                |
| Bot waits after sign-in or restart             | Reopen **Computer** on the controlling device and choose **Give back**. If the first device disconnected, an access manager can take over after thirty seconds and give control back.                                                               |

To pause until the next start or boot, run `systemctl --user stop matter-bot-host.service`. Resume with `systemctl --user start matter-bot-host.service`.

**Rebuild or move the checkout.** Finish active runs, give back control and run `matter/bot-computer/linux-host.sh remove`. This stops and disables the managed unit and removes only its unit file. Back up the entire `~/.local/share/matter-bot-host/` directory privately while stopped. It contains the environment identity, chats, secrets, control state and browser profiles. Update the checkout, select its pinned Node, run `install`, refresh the browser files if needed and run `check` again. When restoring a backup, restore it under the service account before starting Matter and keep the old host stopped. For permanent removal the administrator can undo lingering with `loginctl disable-linger USER` if no other user services need it.

**Legacy profiles.** Before the first launch of an existing named profile, verify its owner and close it. Under `userdata/server-browser/`, put the old handle in `legacy-bot-owners/<immutable-bot-id>`. Matter moves the closed `profiles/bot-<handle>` to `bot-profiles/<immutable-bot-id>`. Leave an unverified profile unbound. It stays in place and the bot starts with a fresh profile.
