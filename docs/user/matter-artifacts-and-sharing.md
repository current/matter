# Artifacts and sharing

An artifact is a document or small app that an agent makes in a chat, such as a report, a web page or an interactive preview. Matter keeps every version, and you can share one with a link.

## Open and edit one

1. Ask an agent for one, for example "write this up as an artifact".
2. Click **Open** on its card in the chat, or **Share** to send someone a link. To see all of a thread's artifacts, open **Artifacts** from the chat header or the command palette.
3. **Preview** shows it, **Edit** changes it and **History** compares and restores versions. **Save version** keeps your edit as a new version.

If the agent saved a newer version while you were editing, Matter asks you to review it before your draft replaces it.

Pages can hold pictures and sound. An agent in a full access chat can use files from the computer it runs on, and Matter saves them inside the page. A page holds up to 256 KB of text, or 3 MB with its pictures and sound. It can't load anything from the internet.

## Fill one in

What you tick, pick and type on a page stays on your device. It is still there when you reopen the page or the agent saves a new version, as long as the fields keep their names. The agent never sees it. **Start over** clears the page.

Some pages mark a part as your answer. Matter then shows two buttons under the page. **Copy** copies the text, and **Add to chat** puts it in that chat's draft so you can read it before you send it.

## Share it

1. If you use the Mac app on the machine that has the thread, first give that machine an address other people can open. Point a domain at your Matter server with a reverse proxy or Cloudflare Tunnel, then enter it in **Settings → Machines → Sharing & access → Artifact custom domain**. Without one, the link uses the address your own window is connected to, which may work only for you.
2. Open the artifact and click **Share**.
3. Choose when the link stops working: **24h**, **7d**, **30d** or **Never**. A bot's artifacts use seven-day links.
4. Click **Create link**.

Anyone with the link can read the artifact and your later edits to it, as long as your machine is on. They see it as you do, with its pictures and sound. If a page can't run offline, they see its source code instead. A shared page doesn't keep what a visitor fills in once they close it, but they can copy its answer.

If you publish links to your own domain, a link made before an update may miss pictures or sound. Share the artifact again to refresh it.

Revoking the link or moving the artifact to Trash ends access.

## Share a whole thread

To let someone watch or join a live thread in their browser, use a [guest link](./guest-links.md) instead.
