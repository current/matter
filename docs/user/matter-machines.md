# Working across machines

## What it does

Matter lets one window connect to several computers at once (for example, your Mac plus a Linux workstation or VPS). You can run threads on any connected machine, link machines so agents on one machine can start and drive threads on another, and move threads between linked machines.

## How to start

### Connect another machine to your app

1. Start a Matter server on the other computer and enable remote access or create a pairing code there.
2. On your Mac or browser, open **Settings → Machines** (titled **Environments**) and click **Add environment**.
3. Paste the pairing link or enter the machine's address and pairing code.

### Share your Mac with other devices or machines

1. Open **Settings → Sharing & access**.
2. Choose how other devices reach this computer:
   - Turn on **Enable network access** for your local network (Matter restarts to apply this change).
   - Set up **Tailscale HTTPS** if your machines are on the same Tailscale network.
   - Or connect through **Matter Connect** for remote access outside your network.
3. Under **Authorized clients**, click **Create link** to generate a pairing link or QR code, and use **Revoke** anytime to remove a device or pairing link.

### Link two machines for agent-to-agent work

1. Open **Settings → Machines** and select the source machine, then open **Linked environments**.
2. Click **Link** and pick another machine or enter its HTTPS or Tailscale address along with a pairing code from that machine's **Sharing & access** (or `t3 pair`).
3. If the source machine already links to a hub with full access, Matter can fetch the pairing code automatically so you do not need to paste one.
4. Check **Also link <target> back to <source>** if agents on both machines should be able to work on each other.

## What is not obvious

- **Hosts must stay awake**: Threads run on the computer where their project lives. If a machine sleeps or goes offline, its agents pause until it wakes.
- **Unlinking an offline machine**: Clicking **Forget** removes a linked environment and ends its remote session if it answers. If the remote machine is offline when you forget it, also revoke its client entry in that machine's **Sharing & access**.
- **Preview tunnel**: In **Settings → Sharing & access**, **Allow the preview tunnel** lets other devices open this machine's local dev servers directly; when off, preview tabs stream from the host instead.
- **Moving threads**: Thread moves travel over peer links directly between the two machines.
