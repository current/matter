# Work across machines

One Matter window can show threads from several computers, such as your Mac and a Linux server. You can also link two machines, so an agent on one can start threads on the other.

## Let other devices reach this machine

Open **Settings → Machines → Sharing & access** on the machine that runs your agents, and pick one:

- **Matter Connect** works from anywhere. Sign in with the same account on your other devices and they find this machine by themselves.
- **Tailscale HTTPS** works if both devices are on your Tailscale network.
- **Network access** works on the same local network. Turning it on restarts Matter.

For the last two, click **Create link** under **Authorized clients** and open the link on the other device, or scan its QR code. You can revoke a device in the same place.

## Add a machine to your window

1. Open **Settings → Machines** and click **Add environment**. Matter calls a machine an environment in some places.
2. Paste the pairing link from the other machine, or enter its address and code.

A Linux machine needs a Matter server running from a checkout. The [Linux host guide](../../matter/bot-computer/README.md) sets one up as a service.

## Link two machines

1. In **Settings → Machines**, open the machine whose agents should reach the other one and find **Linked environments**.
2. Click **Link** and pick the other machine, or enter its address and a pairing code.
3. If the other machine's agents should reach back, tick the box that links it back.

## Good to know

- A thread runs on the machine that has its project. If that machine sleeps, the thread waits until it wakes.
- To move a thread, choose **Continue on another machine…** in its menu.
- **Forget** removes a linked machine. If that machine is offline, also revoke the link in its own **Sharing & access**.

[Remote access](./remote-access.md) has the details, including the command-line setup.
