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
4. Pick how long the link lasts: 1 day, 7 days (the default), 30 days, or until you stop it.
5. Send the copied link to the people you want to invite. Anyone with the link can join until it ends.

The thread shows each full-access guest’s name beside their messages. The agent receives the message without a guest label. Everyone with the link has the same access. To change access or remove someone, create a new link and share it only with the people you want to keep.

The thread shows when the link ends. After that, guests see that it has ended and can ask you for a new one. Links you made before end dates existed keep working until you stop them.

Choose **Stop sharing** anytime to revoke immediately. Archiving or deleting the thread, moving it to another machine, generating a new link, or unlinking T3 Connect also ends the link.

### Links from before access levels

Links made by older versions of T3 Code (or by an app that does not offer the choice yet) keep working as before: guest messages appear at the end of the thread (**Request** in the sidebar). Choose **Send** to run one as a normal turn (in the thread's current permission mode—review text and files first) or **Dismiss**.

## What guests can see and attach

- **Visible**: Thread messages, files, agent replies, images, reasoning, plans, questions, and command output. Anything the agent printed is visible—only share threads you're comfortable exposing.
- **Restricted**: No diffs, file browser, model switching, forking, or reverting. Even with full access, guests cannot answer secret or sign-in requests, approve raising the thread's access, approve push hooks, or approve for the rest of a session or always. If the provider does not offer both one-time approval and decline, only the owner can answer.
- **Attachments**: Up to 4 files (10 MB total) per message (PNG, JPEG, GIF, WebP images + other files). Messages waiting for your approval hold up to 20 MB total; dismissing or ending the link deletes their files.
