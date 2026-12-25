# Get started with Matter

Matter runs the coding agents installed on your machine, such as Claude Code, Codex and Grok Build, side by side in one window. You use the subscriptions or API keys you already have, and your code and prompts go from your machine to the agent's own provider. Matter collects no usage data.

## Install and set up

1. On an Apple Silicon Mac with macOS 13 or later, run:

   ```bash
   brew install --cask current/tap/matter
   ```

   You can also take the DMG from [releases](https://github.com/current/matter/releases). Matter isn't notarized by Apple, so clear the quarantine flag before you open that copy:

   ```bash
   xattr -dr com.apple.quarantine /Applications/Matter.app
   ```

2. Open Matter. Setup starts with the agents it found. Click **Set up** or **Sign in** next to one. You need at least one before you can chat. If you skip this, your first message stays in the composer and offers to set one up.
3. Under **Projects**, choose a folder, or click **Find my projects** to bring in earlier sessions. Then pick a look and any extras you want, and click **Open Matter**. You can skip any step.
4. Click **New thread** in the sidebar. Under the composer, pick the project and branch, and choose whether the agent works in your checkout (**Local**) or in a copy of its own (**Worktree**).

Matter doesn't come as an app for Windows, Linux, Intel Macs or Android yet. [Building from source](../build-from-source.md) lists what works where.

## Find your way around

- Before your first project the sidebar shows only **New thread** and **Add project**. Tasks, Issues, Pull requests and Automations appear with the first project.
- The sidebar starts with **Needs you**: questions, approvals, plans to review and failed runs you haven't opened. Then come **Pinned**, **Active** and older threads by date. `Cmd+Shift+U` opens the next thread that needs you.
- The tray button beside search opens the **Needs you** page, which lists everything waiting on you on all your machines: chats, bots, decisions and workflows. Answer there, or press `E` to open the chat. `J` and `K` move, and `S` snoozes a bot's request or a decision.
- **Archive** puts a finished thread in the folded **Archived** section at the bottom of the sidebar. **Hide** takes it out of the sidebar altogether. Hidden threads are in **Settings → Chat → Threads → Hidden**.
- Old worktrees take up space. **Settings → Advanced → Maintenance → Unused worktrees** shows how much, and **Review** lists them so you can delete the ones you pick. Their branches, commits and chats stay. **Select all** picks everything under **Safe to delete**, which holds no uncommitted files. If you pick one under **Check first**, **Keep** saves its uncommitted files on a new branch named after the old one, such as `fix-login-kept`. **Ask an agent** opens a chat that finds out what is worth keeping. Files Git ignores, such as `.env`, are always deleted.
- `Shift+Tab` switches between the default, plan and goal modes. So do `/plan`, `/goal` and `/default`.
- `Cmd+,` opens Settings, and `/` or `Cmd+F` searches it.
- Bots, Matter Design, voice and the other extras are off until you turn them on in **Settings → Bots and add-ons**.

## Next

- [Use several accounts and subagents](./matter-subagents-and-accounts.md)
- [Use Matter from your phone](./matter-phone.md)
- [Connect more machines](./matter-machines.md)
- [Set up a bot](./matter-bots-and-rooms.md)
