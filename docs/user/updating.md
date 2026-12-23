# Updating Matter

Matter clients and servers can run on different machines and must share a compatible orchestration protocol. When a server or provider is behind, the sidebar update button and **Settings → Environments** handle updates.

The Mac app updates from its own update button. Matter publishes no separate download for servers yet, so a Linux server is updated by pulling the source and building it again. Where this page mentions `t3 update`, Stable, or a background service, it describes T3 Code's releases.

## Update everything at once

On a machine that is always on (up about 22 hours a day for two of the last three days), the desktop app and the Matter background service download updates for their current track in advance. On other machines, such as laptops and new installs, updates download when you choose to update. Preparing an update leaves the app and server running. Choose when to install it, since restarting can interrupt work. Nightly builds can download several times a day. The desktop app also waits for you when Windows or NetworkManager marks the connection as metered.

Click the **Update** button at the bottom of the sidebar (web or desktop) to update outdated providers, behind servers, and the desktop app in one step.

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
- Updating from V1? Read [Threads from older Matter versions](./thread-migration.md).

## Update a connected server manually

| Situation                           | Action                                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Background service / desktop server | Click **Update server** in **Settings → Environments** (desktop hosts relaunch automatically).                        |
| Linux server from a checkout        | Pull the newest source and run the install step of the [Linux host guide](../../matter/bot-computer/README.md) again. |

Each server checks npm/Homebrew/pnpm using its own local registry and proxy settings.

## Update providers

Open **Settings → Providers** and click **Update now** on individual providers or **Update all** across connected environments. Running chats keep using their current CLI until they end; new sessions and model catalogs refresh automatically. (Provider update checks in **Settings → Maintenance** must be enabled to fetch model catalog updates.)

Turn on **Automatically update provider CLIs** in **Settings → Providers → Advanced** to install compatible updates per environment when no agent is working or waiting for your approval. A new release is installed once it has been out for a day, and a failed update is retried once a day later (requires provider update checks).

## Mobile updates

- Update connected environments and providers from **Settings → Environments** on mobile.
- To update the iPhone or iPad app, pull the newest source and [build it again](../build-from-source.md#iphone-and-ipad).

## Troubleshooting

- **Version mismatch**: Update whichever side (app or server) the connection notice names.
- **Failed update**: Retry once; confirm you updated the host machine (not just the client) and that only one server owns the Matter home directory.
- **Update refused: run the command from the refusal on the server machine**: A background service last started by an older version may roll an update back when its database upgrade takes long. After an earlier timeout, or with a large database, the server refuses the update from the app and keeps running. Update on the host once instead, in a terminal outside Matter, since stopping the service closes Matter's terminals. It has no time limit but makes no backup, and the server is down until the upgrade ends. On Linux:
  1. Stop the service: `systemctl --user stop t3code`.
  2. Copy the database file that the message names, with any `-wal` and `-shm` files beside it. For the default Matter home: `mkdir -m 700 ~/matter-backup && cp ~/.matter/userdata/statev2.sqlite* ~/matter-backup/`. An older install can keep its data in `~/.t3` instead; the message names the folder. Versions before 0.1.0 use `state.sqlite` instead of `statev2.sqlite`.
  3. Run the command from the message (`t3 update --yes --base-dir <Matter home>`). It returns right away and the service finishes the upgrade; follow "Upgrading database (N of M)" in `userdata/logs/boot-service.log` in that Matter home. If the upgrade is interrupted, finished steps are kept and only the interrupted one starts over. Later updates can run from the app again, however long the database upgrade takes.
- **Desktop won't start?** If the recovery window reports an incompatible migration history, use the build that last wrote to the database or install a compatible update. Select **Update** if available or **Copy details** for a bug report.
