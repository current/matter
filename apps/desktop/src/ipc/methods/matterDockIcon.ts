import { DesktopDockIconSchema, type DesktopDockIcon } from "@t3tools/contracts/ipc";
import { systemPreferences } from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import { DOCK_ICON_CHANNEL } from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const preference = "MatterDockIcon";

export const installMatterDockIcon = Effect.fn("desktop.ipc.installMatterDockIcon")(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "darwin") return;
  const app = yield* ElectronApp.ElectronApp;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const directory = environment.isPackaged
    ? environment.path.join(environment.resourcesPath, "matter-dock")
    : environment.path.join(environment.rootDir, "assets/matter/dock");
  const isDockIcon = Schema.is(DesktopDockIconSchema);
  const read = (): DesktopDockIcon => {
    const saved = systemPreferences.getUserDefault(preference, "string");
    return isDockIcon(saved) ? saved : "dark";
  };
  const apply = (icon: DesktopDockIcon) =>
    app.setDockIcon(environment.path.join(directory, `${icon}.png`));

  // The signed bundle already supplies Dark. Leave its native rendering alone until a switch.
  yield* Effect.gen(function* () {
    const saved = read();
    if (!environment.isPackaged || saved !== "dark") yield* apply(saved);
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not restore Matter Dock icon", cause)),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: DOCK_ICON_CHANNEL,
      payload: Schema.UndefinedOr(DesktopDockIconSchema),
      result: DesktopDockIconSchema,
      handler: Effect.fn("desktop.ipc.dockIcon")(function* (icon) {
        if (icon === undefined) return read();
        yield* apply(icon);
        systemPreferences.setUserDefault(preference, "string", icon);
        return icon;
      }),
    }),
  );
});
