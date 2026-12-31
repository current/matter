# Performance regression checks

Compare matched workloads with `ab <checkoutA> <checkoutB>` on one machine.
Use each runner's `--help` for cases.

- [Server](../../scripts/metrics/server) — `vp run report:server run --only rest,quiet,working`
  measures fixed cost, thread scaling and editing throughput. Requires the real Claude CLI.
  Use `--no-agent-scope` **only on Linux** to match macOS and Windows.
- [Web](../../scripts/metrics/web) — install with `node scripts/node_modules/playwright-core/cli.js install --only-shell chromium`.
  For `vp run report:client`, inspect later long tasks in `--trace` for shortcut latency.
  Compare `--renders` runs separately. Use at least two independent runs per side.

## Wire and payload budgets

Capture both checkouts for stream, schema, sync or subscription changes.
[CI](../../.github/workflows/ci.yml) runs the checks. [The reporter](../../.github/workflows/thread-transfer-report.yml) posts results.

```sh
vp run report:wire run --out /tmp/before.json
# In the changed checkout
vp run report:wire run --out /tmp/after.json
vp run report:wire compare /tmp/before.json /tmp/after.json
```

- Bound bytes and rows before decoding. Represent skipped history as gaps only for clients
  that render them. Never detach visible fork ancestry. A page can start mid-run without a prompt.
- Keep raw command, tool and file-change bodies off snapshots. Stream command output through
  [CommandOutputHub](../../apps/server/src/orchestration-v2/CommandOutputHub.ts) before ingestion
  and only to expanded rows. Per-chunk events stall every thread.
- Seek indexes for cursors and recovery. Serialize log writes asynchronously.
  Coalesce background work per thread and ignore output deltas.

## Mobile switch metrics

Use [`vp run mobile:metrics`](../../scripts/metrics/mobile) on one device model with matching native
fingerprints and `--ab-rounds 2` or more. Dev supports render counts but tooling distorts heap growth.
Use iOS `--build release --soak <n>` for leaks. Android requires an attached emulator and dev build.

Nitro shares UIKit's thread. Mount first-screen atoms before app load, read synchronously and
submit rows in a layout effect. Measure the first Core Animation commit after `CellForItem`.
The next-frame mark can lag.

<<<<<<< refs/up/ours
## Nitro launch

`apps/mobile-nitro` runs JavaScript on the main thread, and React's scheduler there is a native
timer. During a cold start UIKit is using that thread, so each scheduler turn (a passive effect
after the first commit, a `setState` from a promise) waits 40 to 75 ms before it runs.

- Anything the first screen shows goes into the first commit: read it with
  `useSyncExternalStore` or an atom and hand it to native in a layout effect. The list applies a
  snapshot in a microtask, so rows submitted in a layout effect draw in the frame that mounts it.
- Mount the atoms that screen reads from [`index.tsx`](../../apps/mobile-nitro/src/index.tsx)
  before the app module loads. An atom first mounted by the render starts loading then, and the
  screen is built twice.
- Rows are on screen at the first `com.apple.coreanimation` `Commit` signpost after UIKit's first
  `CollectionView` `CellForItem` signpost. The app's `home-rows-loaded` mark is the next animation
  frame, which a stalled commit after that one delays by 200 ms or more.

## Persistence and background work invariants

- Event-store sequence cursors and startup recovery candidate selection must seek indexes rather
  than scan retained history or decode completed threads just to discover no work remains.
- Trace and provider logs must use asynchronous, serialized writes and rotation—synchronous appends
  stall the server event loop on slow disks (especially Windows).
- Background awareness and settlement work must coalesce per thread and ignore high-frequency
  transcript/tool-output deltas.
- SQLite runs on worker connections (writer, checkpointer, readers), so a setting made with `sql`
  in the persistence setup reaches only the writer. Settings every connection needs go in the
  client's `pragmas`: readers without `temp_store = MEMORY` spilled ORDER BY sorts to temp files,
  about half of the server's disk writes at a 14 GB database.
- Rows that streaming rewrites (turn items, nodes) update only their changed columns when the
  keyed columns hold. An upsert that sets every column rewrites each of the table's indexes, which
  was about a quarter of a streaming write's WAL frames.
- A larger `cache_size` or `mmap_size` measured no faster at 14 GB: reads already go through the
  OS cache, and mmap adds SIGBUS on I/O errors. Measure with a cold cache before raising them.

## Mobile looping animations

`apps/mobile/package.json` enables Reanimated's `DISABLE_COMMIT_PAUSING_MECHANISM` for iOS keyboard
avoidance without React Native's `preventShadowTreeCommitExhaustion`. Continuous Reanimated frames
(`withRepeat`) commit to the shadow tree every frame and can starve React's JS commits, freezing the
screen (or aborting in dev with `ShadowTree.cpp: assertion failed`). Use React Native's `Animated`
with `useNativeDriver: true` for looping animations that run beside heavy content (see
[`thread-work-log.tsx`](../../apps/mobile/src/features/threads/thread-work-log.tsx)).
||||||| refs/up/base
## Nitro launch

`apps/mobile-nitro` runs JavaScript on the main thread, and React's scheduler there is a native
timer. During a cold start UIKit is using that thread, so each scheduler turn (a passive effect
after the first commit, a `setState` from a promise) waits 40 to 75 ms before it runs.

- Anything the first screen shows goes into the first commit: read it with
  `useSyncExternalStore` or an atom and hand it to native in a layout effect. The list applies a
  snapshot in a microtask, so rows submitted in a layout effect draw in the frame that mounts it.
- Mount the atoms that screen reads from [`index.tsx`](../../apps/mobile-nitro/src/index.tsx)
  before the app module loads. An atom first mounted by the render starts loading then, and the
  screen is built twice.
- Rows are on screen at the first `com.apple.coreanimation` `Commit` signpost after UIKit's first
  `CollectionView` `CellForItem` signpost. The app's `home-rows-loaded` mark is the next animation
  frame, which a stalled commit after that one delays by 200 ms or more.

## Persistence and background work invariants

- Event-store sequence cursors and startup recovery candidate selection must seek indexes rather
  than scan retained history or decode completed threads just to discover no work remains.
- Trace and provider logs must use asynchronous, serialized writes and rotation—synchronous appends
  stall the server event loop on slow disks (especially Windows).
- Background awareness and settlement work must coalesce per thread and ignore high-frequency
  transcript/tool-output deltas.

## Mobile looping animations

`apps/mobile/package.json` enables Reanimated's `DISABLE_COMMIT_PAUSING_MECHANISM` for iOS keyboard
avoidance without React Native's `preventShadowTreeCommitExhaustion`. Continuous Reanimated frames
(`withRepeat`) commit to the shadow tree every frame and can starve React's JS commits, freezing the
screen (or aborting in dev with `ShadowTree.cpp: assertion failed`). Use React Native's `Animated`
with `useNativeDriver: true` for looping animations that run beside heavy content (see
[`thread-work-log.tsx`](../../apps/mobile/src/features/threads/thread-work-log.tsx)).
=======
In `apps/mobile`, looping Reanimated commits can starve React under keyboard avoidance.
Use [Animated with the native driver](../../apps/mobile/src/features/threads/thread-work-log.tsx).
>>>>>>> refs/up/theirs
