# Bot computer host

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
