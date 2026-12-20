import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import * as DesktopIsland from "./DesktopIsland.ts";
import type { IslandSettings, IslandSnapshot } from "../../../../matter/island/types.ts";

const ISLAND_SYNC_SNAPSHOT_CHANNEL = "desktop:island-sync-snapshot";
const ISLAND_UPDATE_SETTINGS_CHANNEL = "desktop:island-update-settings";
const ISLAND_OPEN_PANEL_CHANNEL = "desktop:island-open-panel";
const ISLAND_CLOSE_PANEL_CHANNEL = "desktop:island-close-panel";

const IslandShortcutModeSchema = Schema.Literals([
  "control",
  "option",
  "command-shift-space",
  "off",
]);

const IslandSettingsPayload = Schema.StructWithRest(
  Schema.Struct({
    enabled: Schema.Boolean,
    shortcut: IslandShortcutModeSchema,
    showNotifications: Schema.Boolean,
    voiceOverlay: Schema.Literals(["orb", "island"]),
    voiceOrbStyle: Schema.String,
    voiceAssistant: Schema.Record(Schema.String, Schema.Unknown),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

const IslandVoiceSessionViewPayload = Schema.StructWithRest(
  Schema.Struct({
    origin: Schema.optional(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

const IslandVoiceSessionPayload = Schema.StructWithRest(
  Schema.Struct({
    global: Schema.optional(Schema.Unknown),
    view: IslandVoiceSessionViewPayload,
    label: Schema.String,
    labels: Schema.Record(Schema.String, Schema.Unknown),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

const IslandSnapshotPayload = Schema.StructWithRest(
  Schema.Struct({
    theme: Schema.Literals(["dark", "light"]),
    mainWindowFocused: Schema.Boolean,
    settings: IslandSettingsPayload,
    threads: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
    selectedThread: Schema.NullOr(
      Schema.Struct({
        environmentId: Schema.String,
        threadId: Schema.String,
        title: Schema.String,
      }),
    ),
    canStartThread: Schema.Boolean,
    canCreateTask: Schema.Boolean,
    localEnvironmentId: Schema.NullOr(Schema.String),
    voice: Schema.Record(Schema.String, Schema.Unknown),
    assistant: Schema.Record(Schema.String, Schema.Unknown),
    voiceSession: Schema.NullOr(IslandVoiceSessionPayload),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

const OpenPanelPayload = Schema.UndefinedOr(
  Schema.NullOr(
    Schema.Struct({
      startVoice: Schema.optional(Schema.Boolean),
    }),
  ),
);

const syncSnapshot = DesktopIpc.makeIpcMethod({
  channel: ISLAND_SYNC_SNAPSHOT_CHANNEL,
  payload: IslandSnapshotPayload,
  result: Schema.Void,
  handler: (raw, event) =>
    DesktopIsland.DesktopIsland.pipe(
      Effect.flatMap((island) => {
        const snapshot = raw as unknown as IslandSnapshot;
        // A renderer cannot replay a transient desktop session into the ordinary snapshot.
        return island.syncSnapshot(
          snapshot.voiceSession?.global || snapshot.voiceSession?.view.origin === "global"
            ? { ...snapshot, voiceSession: null }
            : snapshot,
          event?.sender.id,
        );
      }),
    ),
});

const updateSettings = DesktopIpc.makeIpcMethod({
  channel: ISLAND_UPDATE_SETTINGS_CHANNEL,
  payload: IslandSettingsPayload,
  result: Schema.Void,
  handler: (raw) =>
    DesktopIsland.DesktopIsland.pipe(
      Effect.flatMap((island) => island.updateSettings(raw as unknown as IslandSettings)),
    ),
});

const openPanel = DesktopIpc.makeIpcMethod({
  channel: ISLAND_OPEN_PANEL_CHANNEL,
  payload: OpenPanelPayload,
  result: Schema.Void,
  handler: (raw) =>
    DesktopIsland.DesktopIsland.pipe(
      Effect.flatMap((island) =>
        island.openPanel(
          raw?.startVoice !== undefined ? { startVoice: raw.startVoice } : undefined,
        ),
      ),
    ),
});

const closePanel = DesktopIpc.makeIpcMethod({
  channel: ISLAND_CLOSE_PANEL_CHANNEL,
  payload: Schema.Unknown,
  result: Schema.Void,
  handler: () => DesktopIsland.DesktopIsland.pipe(Effect.flatMap((island) => island.closePanel())),
});

export const installDesktopIslandIpc = Effect.fn("desktop.ipc.installIsland")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  yield* ipc.handle(syncSnapshot);
  yield* ipc.handle(updateSettings);
  yield* ipc.handle(openPanel);
  yield* ipc.handle(closePanel);
});
