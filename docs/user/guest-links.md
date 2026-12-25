# Guest links

Share a single thread with a teammate in their browser—no account required. Guests see messages and agent activity stream live. You choose whether they only watch or can also work in the thread.

## Prerequisites and sharing

- Enable **Settings → Labs → Guest links** on the host machine (turning it off pauses all active guest links on that machine).
- Link the host to [T3 Connect](./remote-access.md) and keep it online while the guest uses the link.

1. Open the thread's menu (or command palette / mobile long-press) and choose **Share with guest**.
2. Choose what the guest can do:
   - **Can view** (the default): they watch the thread and cannot send anything.
   - **Full access**: they send messages to the agent (queued behind a running turn), stop turns, and answer the agent's questions and approvals, as you would. The agent runs on your machine with the thread's permission mode, so share full access only with someone you trust with that machine.
3. On desktop and web you can also pick **Run on** to move the thread to a [linked machine](./remote-access.md) first. The link is made on that machine only after the move succeeds; if the move fails, no link is made anywhere.
4. To keep the thread's history to yourself, turn on **Hide earlier messages**. See [Hide earlier messages](#hide-earlier-messages).
5. Pick how long the link lasts: 1 day, 7 days (the default), 30 days, or until you stop it.
6. Send the copied link to the people you want to invite. Anyone with the link can join until it ends.

The thread shows each full-access guest’s name beside their messages. The agent receives the message without a guest label. Everyone with the link has the same access. To change access or remove someone, create a new link and share it only with the people you want to keep.

Guests first read that you're sharing a chat with an AI agent and what the link lets them do. Your name isn't shown. When someone stops the agent, everyone else reads who did.

If your computer sleeps or loses its connection, guests see that the page is reconnecting. It keeps what they were typing and catches up by itself. To open the link for the first time, your computer has to be online.

The thread shows when the link ends. After that, guests see that it has ended and can ask you for a new one. Links you made before end dates existed keep working until you stop them.

Choose **Stop sharing** anytime to revoke immediately. Guest messages the agent hasn't started on are cancelled when the link ends. Hiding or deleting the thread, moving it to another machine, generating a new link, or unlinking T3 Connect also ends the link.

### Hide earlier messages

With this on, guests join an empty chat and see only what comes after you made the link. They don't see earlier messages, files, command output or open questions, and the page calls the thread "Shared chat" so its title gives nothing away. It works with both access levels.

- The agent still knows the whole thread and may mention earlier parts when it answers. Matter tells it that the guest can't see them, but that doesn't stop it from repeating something. Start a new thread if the history has to stay private.
- A turn that is still running when you make the link counts as earlier, so its output stays hidden to the end. So does work that carries on from it, such as a restart after an interruption.
- A guest with full access can write while an earlier turn runs. Their message waits on their page, then gets a turn of its own. They can't stop the earlier turn. It also waits while the agent finishes something it picked up by itself, such as a reply about older background work.
- A message you send while the agent finishes work like that joins it, so guests may not see your message or its answer. If you resume an interrupted turn then, it starts once that work is done.
- Only you can approve what background agents ask for, even agents a guest's own message started. Guests don't see those requests.
- Matter shows only what it can tell is new. The list of files a turn changed, reports from phone calls and other bots, and what background work from before the link brings back all stay hidden, and so do the agent's replies to them.
- A schedule you made before the link can still run. Guests see the agent's reply, not the schedule's prompt.
- The choice stays with the link. To change it, make a new link.
- Everyone on the link sees the same part of the thread, whenever they join.

The thread shows **Earlier messages hidden** beside the live link. If the thread's machine runs a version of Matter that can't hide earlier messages, no link is made and Matter asks you to update that machine first. Don't go back to an older version of Matter on a machine while such a link is live: the older version doesn't know the setting and would show guests everything. Stop sharing first.

### Links from before access levels

Links made by older versions of T3 Code (or by an app that does not offer the choice yet) keep working as before: guest messages appear at the end of the thread (**Request** in the sidebar). Choose **Send** to run one as a normal turn (in the thread's current permission mode—review text and files first) or **Dismiss**.

## What guests can see and attach

- **Visible**: Thread messages (only the ones after the link if you [hide earlier messages](#hide-earlier-messages)), files, agent replies, images, reasoning, plans, questions, and command output. Anything the agent printed is visible—only share threads you're comfortable exposing.
- **Folders**: Guests see files by their place in the project, not the full folder on your computer. Your home folder shows as `~`. Pictures of your screen are shown as they are, and files you attach are sent as they are, any folder names inside them included.
- **Restricted**: No diffs, file browser, model switching, forking, or reverting. Even with full access, guests cannot answer secret or sign-in requests, approve raising the thread's access, approve push hooks, or approve for the rest of a session or always. If the provider does not offer both one-time approval and decline, only the owner can answer.
- **Attachments**: Up to 4 files (10 MB total) per message (PNG, JPEG, GIF, WebP images + other files). Messages waiting for your approval hold up to 20 MB total; dismissing or ending the link deletes their files.
