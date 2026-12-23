# Artifacts and sharing

An artifact is a document or small app that an agent makes in a chat, such as a report, a web page or an interactive preview. Matter keeps every version, and you can share one with a link.

## Open and edit one

1. Ask an agent for one, for example "write this up as an artifact".
2. Click its card in the chat. To see all of a thread's artifacts, open **Artifacts** from the chat header or the command palette.
3. **Preview** shows it, **Edit** changes it and **History** compares and restores versions. **Save version** keeps your edit as a new version.

If the agent saved a newer version while you were editing, Matter asks you to review it before your draft replaces it.

## Share it

1. If you use the Mac app on the machine that has the thread, first give that machine an address other people can open. Point a domain at your Matter server with a reverse proxy or Cloudflare Tunnel, then enter it in **Settings → Machines → Sharing & access → Artifact custom domain**. Without one, the link uses the address your own window is connected to, which may work only for you.
2. Open the artifact and click **Share**.
3. Choose when the link stops working: **24h**, **7d**, **30d** or **Never**. A bot's artifacts use seven-day links.
4. Click **Create link**.

Anyone with the link can read the artifact and your later edits to it, as long as your machine is on. Documents and interactive previews show as you see them. For an HTML page or React app, readers see the source code instead, and the share window says so. Revoking the link or moving the artifact to Trash ends access.

## Share a whole thread

To let someone watch or join a live thread in their browser, use a [guest link](./guest-links.md) instead.
