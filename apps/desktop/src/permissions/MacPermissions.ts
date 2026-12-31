import type { SystemPermission } from "@t3tools/contracts/ipc";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Electron from "electron";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { MAC_PERMISSION_SETTINGS_URLS } from "./MacPermission.ts";
import { loadMacPermissionGuide } from "./MacPermissionGuide.ts";

export interface MacPermissionGuideOptions {
  /** Comes back to the front once the guide closes. */
  readonly owner?: Electron.BrowserWindow | null;
  /** The click that asked, in global screen points; the tile flies from it. */
  readonly from?: { readonly x: number; readonly y: number } | undefined;
  /** A second opinion on whether the permission is granted, beside macOS's own answer. */
  readonly isGranted?: (permission: SystemPermission) => boolean | Promise<boolean>;
}

export class MacPermissions extends Context.Service<
  MacPermissions,
  {
    /**
     * Opens System Settings with the guide beside it and walks through the permissions still
     * missing, one after another. Returns once the first shows; false when none is missing.
     */
    readonly guide: (
      permissions: ReadonlyArray<SystemPermission>,
      options?: MacPermissionGuideOptions,
    ) => Effect.Effect<boolean>;
    /** The same for one permission, opening its list even when it is already granted. */
    readonly openSettings: (
      permission: SystemPermission,
      options?: MacPermissionGuideOptions,
    ) => Effect.Effect<boolean>;
    readonly isGranted: (permission: SystemPermission) => Effect.Effect<boolean>;
  }
>()("@t3tools/desktop/permissions/MacPermissions") {}

class MacPermissionGuideError extends Schema.TaggedError<MacPermissionGuideError>()(
  "MacPermissionGuideError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not show the permission guide.";
  }
}

const focus = (window: Electron.BrowserWindow | null | undefined) => {
  if (!window || window.isDestroyed()) return;
  window.show();
  window.focus();
};

export const layer = Layer.effect(
  MacPermissions,
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const scope = yield* Effect.scope;
    const file = "matter-permission-guide.dylib";
    const native = yield* Effect.cached(
      Effect.tryPromise({
        try: () =>
          loadMacPermissionGuide(
            environment.isPackaged
              ? environment.path.join(environment.resourcesPath, "matter-permission-guide", file)
              : environment.path.join(
                  environment.rootDir,
                  "matter/permission-guide/build",
                  environment.processArch,
                  file,
                ),
          ),
        catch: (cause) => new MacPermissionGuideError({ cause }),
      }).pipe(
        Effect.tapError((error) => Effect.logWarning(error.message, error.cause)),
        Effect.orElseSucceed(() => null),
      ),
    );
    let following: Fiber.Fiber<void> | undefined;

    const openPane = (permission: SystemPermission) =>
      Effect.promise(() =>
        Electron.shell.openExternal(MAC_PERMISSION_SETTINGS_URLS[permission]).then(
          () => true,
          () => false,
        ),
      );

    const guide = Effect.fn("MacPermissions.guide")(function* (
      permissions: ReadonlyArray<SystemPermission>,
      { owner, from, isGranted }: MacPermissionGuideOptions = {},
    ) {
      if (environment.platform !== "darwin") return false;
      // An app that never asked is not in the Microphone list yet, so macOS asks first.
      if (
        permissions.includes("microphone") &&
        Electron.systemPreferences.getMediaAccessStatus("microphone") === "not-determined"
      ) {
        yield* Effect.promise(() =>
          Electron.systemPreferences.askForMediaAccess("microphone").catch(() => false),
        );
      }
      const granted = (permission: SystemPermission) =>
        Effect.promise(async () => (await isGranted?.(permission)) ?? false).pipe(
          Effect.catchCause(() => Effect.succeed(false)),
        );
      const missing = yield* Effect.filter(permissions, (permission) =>
        Effect.map(granted(permission), (done) => !done),
      );
      if (missing.length === 0) return false;
      const panel = yield* native;
      if (!panel) return yield* openPane(missing[0]!);
      if (following) yield* Fiber.interrupt(following);
      if (!panel.show(missing, from)) return false;
      following = yield* Effect.gen(function* () {
        for (;;) {
          yield* Effect.sleep("700 millis");
          const active = panel.active();
          if (active === null) return focus(owner);
          if (owner?.isDestroyed()) return;
          if (yield* granted(active)) panel.granted(active);
        }
      }).pipe(Effect.ensuring(Effect.sync(() => panel.close())), Effect.forkIn(scope));
      return true;
    });

    return MacPermissions.of({
      guide,
      openSettings: Effect.fn("MacPermissions.openSettings")(function* (permission, options) {
        if (environment.platform !== "darwin") return false;
        return (yield* guide([permission], options)) || (yield* openPane(permission));
      }),
      isGranted: Effect.fn("MacPermissions.isGranted")(function* (permission) {
        if (environment.platform !== "darwin") return false;
        return (yield* native)?.isGranted(permission) ?? false;
      }),
    });
  }),
);
