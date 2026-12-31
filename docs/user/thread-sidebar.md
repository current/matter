# Working with threads

## Start a thread

On web and desktop, **New thread** starts in the project the list is showing, else in the project of the thread you have open. With neither, it asks you to pick one. Mobile reuses the last project unless you turn off **Settings → General → Use last project**.

Threads in one checkout share files and a branch. Choose **New worktree** for isolation, or **New thread in this worktree** in the branch toolbar to share one. On web and desktop, Shift-click several models in a new Git thread to give each the same prompt in its own worktree.

Press `Cmd/Ctrl+Enter` to send and open another draft or, from an idle thread, advance to the next thread. Add Shift if that's already your send shortcut.

### Start without a project

Pick **No project** (`mod+alt+n` on web or desktop). **Turn into project** keeps the scratch folder in place. Use [Git actions](./source-control.md#show-git-actions) → **Initialize Git** for version control. Deleting the thread leaves its folder under `~/.matter/scratch` (`~/.antimatter/scratch` on a Mac). Scratch threads aren't available inside a Git-managed Matter data directory.

## Move or repair a thread

Choose **Move to project…** on an idle thread. The conversation and link follow you. Files stay behind. [Moving between machines](./remote-access.md#continue-a-thread-on-another-machine) can transfer files too.

For a missing workspace, restore it and choose **Check again**, **Choose folder** for a worktree, or **Continue without project** for an empty folder. **Change project folder** affects every thread using that project folder.

## Find and organize work

- Search by title, branch, PR, project or message with `Cmd/Ctrl+K` or mobile thread search. Quote an exact phrase. Missing results? On web or desktop, check that the menu above the list shows **All activity** and that the server button beside it shows **All environments**.
- **Copy reference** prefers the PR. Use **Copy link** (**Copy thread** on mobile) for the conversation or **Copy other → Thread ID** for scripts.
- **Resize or hide** (web/desktop): Drag the sidebar's right edge to resize it. Hide it with the button at its top or by dragging the edge past its minimum width. While it is hidden, a narrow strip keeps your main pages, bots and pinned threads one click away.
- **Sections** (web/desktop): Threads that wait on you come first, then **Pinned**, then **Active** with the newest run on top. The rest are filed by date, with **Snoozed** and **Archived** at the end. Click a section's name to fold it.
- **Pin and reorder**: Pin a thread from its menu. On web and desktop, drag pinned threads to change their order. On Android, use **Arrange threads** or **Move up / Move down** in the thread menu. The order syncs across devices.
- **Titles**: On web and desktop, double-click a title or press `F2` to rename it. Choose **Regenerate title** from a thread's menu for a new one, or customize title style in **Settings → Threads → Text generation → Thread title instructions** (global or per-project).

### Group threads (beta)

A group keeps threads with a shared goal together, across projects and machines. Turn on **Settings → Labs → Thread groups** for each machine.

The sidebar on web and desktop does not show groups. You can still add a thread to one with **Add to group…** in its menu, and agents can read groups and move threads between them. Android lists grouped threads together.

### Group threads by project

On web, desktop, iPhone and iPad, open the thread list's view or filter menu and set **Group By** to **Project**.

## Archive, snooze, and hide

Use the thread menu. On web and desktop, `mod+z` undoes a change while the notice is visible.

- **Snooze** until a preset time, **Custom…** or **Indefinitely**. Work continues. Input requests, errors and messages can wake it early. Expand **Snoozed** in the sidebar and choose **Wake thread**. Edit presets in **Settings → Threads → Snooze options**.
- **Archive** keeps the thread searchable. Reopen it from **Archived** or send a message. Idle terminals close and [archive actions](./t3-json.md) can run. Check [worktree cleanup](./project-settings.md#storage-cleanup) before leaving uncommitted work.
- **Hide** removes it from the sidebar and search and blocks messages, including automations. Restore it in **Settings → Threads → Hidden**.

## Link a pull request

Open PRs matching the branch link automatically. Right-click a PR link on web or desktop to link or unlink it. By default, seven idle days or a PR closed without merging can archive a thread. When a PR merges, the open thread asks whether to archive it. To archive merged threads without asking, turn on **Settings → Threads → Auto-archive merged threads**. Other open linked PRs prevent this. Active work and pending input block automatic archiving.

Change the rules in **Settings → Threads** or choose the thread title → **Auto-archive behavior → Never**. See [PR watching](./source-control.md#linked-pull-requests-and-watching).

## Resume after a usage limit

Choose **Resume** in an empty composer after reset. If the provider gives a reset time, choose **Resume at reset** or **Snooze until reset**. Set defaults in **Settings → Usage limits**. Choose **Cancel auto-resume** to stop retries.

## Side chats

On web or desktop send `/side <question>` or `/btw <question>`, or select reply text and choose **Ask in side chat**. The side chat shares the parent's folder, permissions and starting context. Find it under **Side chats** in thread details or above the mobile composer. Choose **Add to chat** to bring back results. Deleting or hiding the parent also affects its side chats.

![The right panel, highlighted, open beside a thread. Its + button opens a new tab: Browser, Terminal, Files, Diff, Pull request, Linked items, Device, or Side chat](./images/right-panel.webp)

Side chats and [subagents](./subagents.md) open beside the thread. Cmd/Ctrl-click to open in the main view. Change the default in **Settings → Chat**. For a separate desktop window enable **Settings → Labs → Thread pop-out windows** and choose **Pop out into window** from the thread menu.
