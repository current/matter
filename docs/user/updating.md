# Updating Matter

The Mac app updates from its own update button. Matter publishes no separate download for servers yet, so a Linux server is updated by pulling the source and building it again. Where this page mentions `t3 update`, Stable, or a background service, it describes T3 Code's releases.

## Update everything at once

On web or desktop, click **Update** in the sidebar to update the desktop app and any servers and providers that are behind.

- The dialog shows what is new and how many chats are running on this computer. Open the line above the buttons to see each machine, what it gets, and why one is skipped.
- **Update when they finish** (desktop app) updates once no chat runs, waits on background work or needs you. Chats you start meanwhile count too. While you use Matter it waits for two quiet minutes first. The button then reads **Updates when chats finish**; click it to see what it waits for, or to change your mind. Quitting Matter cancels it. A sleeping Mac doesn't update; it starts the wait again when it wakes.
- **Update now** stops the chats that are running. They go on after the restart when [Continue threads after restarts](#continue-threads-after-restarts) is on; otherwise you continue each one yourself.
- **Don't restart yet** stops the countdown before the restart. Click the button again when you are ready.

## Switch between Stable and Nightly

In the desktop app, change **Settings → About → Update track** to switch connected machines together.

- Moving a background service to an older Stable release requires running `t3 update --channel stable --allow-downgrade` on that host.
- A switch is blocked if the machine's database has schema changes the target track doesn't support yet. macOS desktop apps must switch on that Mac.

## Continue threads after restarts

**Settings → Maintenance → Continue threads after restarts** is enabled by default. After an update, crash, or reboot (once Matter starts again), supported active threads automatically resume—and threads waiting on subagents or monitors are woken and notified that background work stopped.

- Threads waiting for your approval/answer/secret—or archived, snoozed, or hidden—are not auto-resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the thread waits for your next message.

## Update a connected server manually

| Situation                           | Action                                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Background service / desktop server | Click **Update server** in **Settings → Environments** (desktop hosts relaunch automatically).                        |
| Linux server from a checkout        | Pull the newest source and run the install step of the [Linux host guide](../../matter/bot-computer/README.md) again. |

Each server checks npm/Homebrew/pnpm using its own local registry and proxy settings.

## Update providers and phones

Use **Settings → Providers → Update** for one agent. Running chats keep their CLI until the session ends. On mobile use **Update all** under **Environments** or **Providers**. To update the iPhone or iPad app itself, pull the newest source and [build it again](../build-from-source.md#iphone-and-ipad).

## Troubleshooting

For a version mismatch, update the side named in the notice. Reload the web app. Check that only one server owns the Matter home. If desktop reports incompatible migrations, use the last build that wrote the database or a compatible update.

### Update refused: old service launcher

If the error gives a `t3 service restart` command, run it on the host including any `--base-dir`, wait for reconnect and retry the app update. Otherwise, for an unverified launcher or database timeout directing you to update manually, follow these steps.

**Manual updates make no automatic database backup.** Work from a terminal outside Matter. Stopping the service closes integrated terminals.

1. Identify the home with `t3 service status`. Check `T3CODE_HOME` in the systemd unit or macOS LaunchAgent, or `--base-dir` in Windows Task Scheduler. Substitute that path throughout. The default is `~/.matter`, or `~/.antimatter` on a Mac. An older install can keep its data in `~/.t3`.
2. Disconnect all desktop SSH environments for this home until recovery finishes. Stop the service without uninstalling it. Wait for both launcher and server to exit.
   - If you ran `__service-launcher` in the foreground, press `Ctrl-C` in its terminal.
   - Linux: `systemctl --user stop t3code.service` then check `systemctl --user status t3code.service` for inactive.
   - macOS: `launchctl bootout gui/$(id -u)/com.t3tools.t3code.service` then wait until `launchctl print gui/$(id -u)/com.t3tools.t3code.service` reports no service.
   - Windows: disable then end `t3code-<domain>-<user>` in Task Scheduler. Verify no `t3.exe` for this home remains.
3. Copy the database and any `-wal` and `-shm` files to a **new directory**. Verify all copies before proceeding. Before 0.1.0 use `state.sqlite`. For the default home on Linux:

   ```sh
   mkdir -m 700 ~/matter-backup && cp ~/.matter/userdata/statev2.sqlite* ~/matter-backup/
   ```

   On Windows use PowerShell:

   ```powershell
   New-Item -ItemType Directory "$HOME\matter-backup" -ErrorAction Stop | Out-Null
   Copy-Item "$HOME\.matter\userdata\statev2.sqlite*" "$HOME\matter-backup\" -ErrorAction Stop
   ```

4. Run the host's update command, typically `t3 update --yes --base-dir ~/.matter`. Use `"$HOME\.matter"` in PowerShell. Keep the correct home and add `--channel nightly` for Nightly. Follow database progress in `userdata/logs/boot-service.log`.
5. Check `t3 service status --base-dir <home>`. If stopped, disabled or missing, run `t3 service install --base-dir <home>` with the updated CLI. Reconnect SSH once running.

## Recover V1 threads

First launch copies `state.sqlite` to `statev2.sqlite`. Later changes don't sync. Messages carry over, live sessions and checkpoints don't. Repeat key constraints on the next turn.

Matter does not have a whole-thread export command. Before a major server update, quit the desktop app and run `t3 backup <folder>`, with `--base-dir` when your data is somewhere other than the default (`~/.matter`, or `~/.antimatter` on a Mac). It copies the database and the files beside it together, so they match, and refuses while a server is running. The copy holds your sign-ins and keys, so keep it private.

If a migrated transcript is missing, inspect your backup read-only without pointing a server at it:

```sh
sqlite3 -readonly /path/to/recovery-copy/state.sqlite
```

```sql
-- List legacy threads
.headers on
.mode tabs
SELECT thread_id, title, updated_at
FROM projection_threads
ORDER BY updated_at DESC;

-- Print one transcript
SELECT role, text, created_at
FROM projection_thread_messages
WHERE thread_id = '<thread-id>'
  AND role IN ('user', 'assistant')
ORDER BY created_at, message_id;
```
