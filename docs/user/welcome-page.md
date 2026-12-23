# Welcome page

Matter opens this page the first time you run it. It has four steps, **Agents**, **Projects**, **Look** and **Extras**, beside a preview of the app that follows what you choose. Each choice applies right away, and you can go through the steps in any order or click **Skip setup** to leave.

To see it again, open **Settings → General → About** and click **Open** next to **Welcome page**.

## Agents

You need one ready agent to chat. Claude Code, Codex and Antigravity come first, then any other agents Matter found on the computer. **Add more agents** holds the rest, and **Browse** there opens the ACP Registry.

**Set up** opens one agent and takes you through it:

1. **Install** runs the vendor's own installer. **Show command** shows what it runs. Matter skips this step if the agent is already installed.
2. **Sign in** gets the vendor's sign-in page ready. It opens in a new tab when you click **Open**.
3. If the page gives you a code, paste it and click **Finish**. On the same computer the page usually finishes the sign-in by itself.

Codex on another device works the other way round: Matter shows a code, and you enter it on the page that **Open** shows. If Matter can't install an agent or sign in to it on that computer, the step offers **Open terminal** instead.

**Set up all** installs every agent that isn't ready, then opens them one after another. If you'd rather wait, click **Continue without an agent**. When you send a message in a chat whose agent isn't set up, Matter offers to set it up then.

## Projects

- **Open a folder** adds any folder with code.
- **Find my projects** reads the history of Claude Code, Codex and Pi on that computer and lists the projects it finds. Pi has to be turned on first, under **Add more agents**. Nothing is read until you click.
- If T3 Code is on the computer, you can copy its projects, chats, settings and shortcuts. This works only before your first project or chat in Matter, and T3 Code keeps everything it has.

Matter selects Git repositories that were active in the last 30 days and have at least three conversations. **Review all** lets you change the selection. The import starts when you finish the last step.

To import more later, open **Settings → Projects → Import projects and their threads**.

### Import limits

Matter brings in conversations from the last 30 days so you can continue them. For each one it keeps your first prompt and the latest messages, up to 200 in all, without tool activity or attachments.

It skips empty or damaged sessions, files over 4 GiB, sessions with more than 32 MiB of text and sessions with more than 100,000 records. One import reads up to 100 conversations and 4 GiB per project. For a bigger project, import it again: conversations you already have are skipped.

## Look

Pick light, dark or the system's appearance, a theme and the interface font. [Change how Matter looks](./matter-appearance.md) covers the rest.

## Extras

Everything here starts off, and each row says what it costs. Depending on your agents and computer you see Claude Cloud, background compaction, switching to an account with usage left, prompt suggestions, Matter Bots and Matter Island. You can turn any of them on or off later in Settings.

If you turn on Matter Island, a card offers microphone access so you can dictate in it. You can leave that for later. macOS asks the first time you dictate, and if you said no, the Island shows a button that opens System Settings.
