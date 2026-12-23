# Artifacts and sharing

## What it does

Matter lets agents and bots save versioned **Artifacts** (**Markdown**, **HTML**, **Interactive UI**, and **React**) that you can preview, edit, compare across versions, export, and publish with a share link. Separately, **Guest links** let you share a live thread with someone in their browser without requiring them to install Matter.

## How to start

### View, edit, and share an artifact

1. Ask an agent or bot to create a document, report, or preview, then click **Open** on the artifact card in the chat (in a bot workspace, you can also open **Artifacts** and click **New artifact**).
2. Use the top segmented control to switch between **Preview**, **Edit**, and **History**.
   - In **Edit**, change the title or source and click **Save version**.
   - In **History**, click **Compare** to diff any saved version against the current one.
3. Click **Download PDF** (or **Download file** / **Share file…**, **Copy Markdown**, or **Copy source** in bot artifacts) to export a saved version.
4. Click **Share** (**Share artifact**) to create a public link. For chat artifacts, pick **Expires** (**24h**, **7d**, **30d**, or **Never**) and create the link; for bot artifacts, choose a read-only 7-day link for the current version or **Share future edits** / **Update link** / **Replace link**.

### Use a custom domain for shared artifacts

1. Open **Settings → Sharing & access** and scroll to **Artifact custom domain**.
2. Enter an HTTPS origin with no path or trailing slash (for example `https://docs.example.com`), point a reverse proxy or Cloudflare Tunnel at your Matter server, and click **Save**. Shared artifacts then serve at `/:slug`.

### Share a live thread with a Guest link

1. Open **Guest link** from the thread's share controls.
2. Choose **What the guest can do** (view or collaborate) and **Machine the thread runs on**.
3. Click **Create link** (or **Move and create link** if you chose another machine), then click **Copy**.

## What is not obvious

- **Moving an artifact to Trash revokes links**: Clicking **Move to Trash** immediately revokes every shared link for that artifact. All versions stay recoverable from **Trash** via **Restore**.
- **Edit conflicts**: If an agent saves a newer version while you are editing, Matter blocks the overwrite and asks you to review before clicking **Replace with my draft**.
- **Code artifacts on share links**: Shared links for app artifacts may show source code without executing the app; the **Share artifact** popover tells you when readers see source only.
- **Guest link replacement and reachability**: Creating a new guest link ends the current one. Sharing from another machine with **Move and create link** requires that machine's **Matter Connect** to be online.
- **Host availability**: Links served directly from your computer only open while that host is reachable unless published through a custom domain setup with snapshot publishing.
