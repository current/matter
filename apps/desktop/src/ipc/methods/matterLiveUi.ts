import { DesktopMatterLiveUiStateSchema } from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { getMatterLiveUiState, setMatterLiveUiEnabled } from "../../../../../matter/liveUi.ts";
import { MATTER_LIVE_UI_CHANNEL } from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const installMatterLiveUi = Effect.fn("desktop.ipc.installMatterLiveUi")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: MATTER_LIVE_UI_CHANNEL,
      payload: Schema.UndefinedOr(Schema.Boolean),
      result: DesktopMatterLiveUiStateSchema,
      handler: Effect.fn("desktop.ipc.matterLiveUi")((enabled) =>
        Effect.sync(() =>
          enabled === undefined ? getMatterLiveUiState() : setMatterLiveUiEnabled(enabled),
        ),
      ),
    }),
  );
});
