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

1. Open the artifact and click **Share**.
2. Pick where the link opens. **share.matter.pm** works for anyone, also while your computer is off. It needs a Matter account, and the dialog offers **Sign in**. **Your computer** keeps the page with you and works while your computer is on and can be reached.
3. Choose when the link stops working: **24h**, **7d**, **30d** or **Never**. A bot's artifacts use seven-day links.
4. Click **Create link**.

On share.matter.pm, Matter stores a copy of the page on its servers until the link ends. Nothing is sent before you click **Create link**, and an agent or a bot can't do it for you. Your later edits go to the same link.

Anyone with the link can read the artifact and your later edits to it. They see it as you do, with its pictures and sound. If a page can't run offline, they see its source code instead. A shared page doesn't keep what a visitor fills in once they close it, but they can copy its answer.

Revoking the link, moving the artifact to Trash or deleting its chat ends access. If Matter's servers can't be reached right then, Matter tells you the link still works and you can try again. When you delete a chat, it keeps trying by itself.

If you sign out of your Matter account, your links stay up but later edits don't reach them. Sign in again to update them.

### Choose where new links open

**Settings → Machines → Sharing & access → New links open from** sets the choice the dialog starts with. A machine that ran Matter before this choice existed keeps making links that open from itself. Links you already made never move.

A build of Matter without Matter accounts has no share.matter.pm. Links then open from your computer or your own domain.

### See what is shared

**Shared now**, in the same place, lists every link from this machine, and the ones your account made on share.matter.pm from other machines. A device sees the ones from other machines only if it may manage access. **Stop sharing** ends one, and **Stop all** ends every link in the list. An address that ended never works again.

### Use your own domain

Point a domain at your Matter server with a reverse proxy or Cloudflare Tunnel, then enter it in **Settings → Machines → Sharing & access → Artifact custom domain**. New links then use that domain instead of the choices above.

If you publish links to your own domain, a link made before an update may miss pictures or sound. Share the artifact again to refresh it.

Without a domain, a link from your computer uses the address your own window is connected to, which may work only for you.
