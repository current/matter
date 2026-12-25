# Matter Connect

Matter Connect lets you reach a machine from your phone or another computer, wherever you are, by signing in to the same Matter account on both. You don't need Tailscale or a shared network, and you don't change anything on your router. It's free.

Your agents, chats and files stay on the machine, which has to be awake and running Matter.

It is off until you turn it on. If you don't see it in Settings, your version of Matter was built without it. You can still [pair devices yourself](./matter-machines.md#let-other-devices-reach-this-machine).

## Turn it on

1. In the Matter app on the machine, open **Settings → Machines → Sharing & access** and turn on **Matter Connect**.
2. Sign in with Google, GitHub or your email address.
3. Click **Turn on**. The first time, Matter also downloads `cloudflared`, the Cloudflare program that opens the connection.
4. Sign in to the same account in Matter on your other device. The machine is in its list.

Two extras are off unless you choose them. **Phone notifications** tells your phone when a chat needs you or finishes. **Approve new devices** makes a device that signs in to your account wait until you approve it.

Sign in from the app. A browser page that comes from your own machine, such as `127.0.0.1` or the machine's Matter Connect address, can't sign you in. Open those with a pairing link.

## How many machines

An account can have 3 machines on Matter Connect. Phones and browsers don't count. To add a fourth, turn it off on one of the others, or pair the fourth yourself.

If Matter Connect has no room for new machines, it says so and doesn't link yours. Try again later. Machines that are already on keep working.

## Turn it off

Flip the same switch in **Sharing & access**. The machine's address stops working and it leaves your account's list. Devices you paired yourself over your network or Tailscale still work.

Signing out is separate: devices you already paired can reach the machine until you turn Matter Connect off.

## What we store

We store the machine's name, ID, public key and web address, your choices for it, and when it was linked. Clerk handles sign-in and holds your email address. What you do in Matter passes through Cloudflare on its way to your other device, and we don't store it.

Some features store more while you use them:

- With phone notifications on, we store your phone's push address. For each chat we also keep its title, project, model and state and a short line about it, until about half an hour after the chat ends or for about a day.
- If you ask us to hold webhooks while the machine is off, we keep each request for up to 24 hours.
- Pages you share on share.matter.pm stay there until their link ends.

The [privacy policy](https://matter.pm/privacy) has the full list.

## Delete your account

In **Settings → Machines → Sharing & access**, find your account and click **Delete…**. Your machines, their addresses, your phones and your shared pages are removed from our servers, and we email you when that's done. Logs and backups can hold parts of it for up to 30 more days. Chats and files on your own devices stay.

Questions go to support@matter.pm.
