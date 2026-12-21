import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  type AnyRoute,
  type ParsedLocation,
  type NavigateOptions,
} from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { APP_DISPLAY_NAME } from "../../branding";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import { startWorkspaceFocusIn } from "../../lib/workspaceFocus";
import type { AppRouter } from "../../router";
import {
  createPopoutContainer,
  popoutStylesLoaded,
  preparePopoutDocument,
  trackSettingsPopout,
} from "../../threadPopoutStore";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { QuitHoldOverlay } from "../QuitHoldOverlay";
import { PortalContainerContext } from "../ui/portal-container";
import { SharedTooltipProvider } from "../ui/shared-tooltip";

const settingsPath = /^\/settings(?:\/|$)/;

// Give the portal its own history, retaining the file routes' ids, validators and lazy loaders.
// Sharing route instances would reparent them in the main window.
function settingsRouter(main: AppRouter, initial: ParsedLocation) {
  const root = createRootRoute();
  const chat = createRoute({ getParentRoute: () => root, id: "_chat" });
  function copy(route: AnyRoute, parent: AnyRoute): AnyRoute {
    const options = { ...route.options };
    // Generated file routes supply both id and path. The code router derives the id from the path.
    Reflect.deleteProperty(options, "id");
    const next = createRoute({ ...options, getParentRoute: () => parent });
    if (route.lazyFn) next.lazy(route.lazyFn);
    return next;
  }
  const section = copy(main.routesById["/_chat/settings"], chat);
  const pages = Object.values(main.routesById)
    .filter((route) => route.parentRoute?.id === "/_chat/settings")
    .map((route) => copy(route, section));
  const history = createMemoryHistory();
  history.replace(initial.href, initial.state);
  const router = createRouter({
    routeTree: root.addChildren([chat.addChildren([section.addChildren(pages)])]),
    history,
  });
  const navigate = router.navigate;
  router.navigate = (options) => {
    if (
      typeof options.to === "string" &&
      options.to.startsWith("/") &&
      !settingsPath.test(options.to)
    ) {
      void window.desktopBridge?.revealWindow();
      return main.navigate(options);
    }
    return navigate(options);
  };
  return router;
}

interface SettingsWindowEntry {
  readonly view: Window;
  readonly name: string;
  readonly router: ReturnType<typeof settingsRouter>;
  readonly content: HTMLElement;
  readonly popups: HTMLElement;
  closing: boolean;
  readonly finishTeardown: () => void;
}

const CLOSE_ANIMATION_TEARDOWN_FALLBACK_MS = 250;

type CreateSettingsWindowResult = SettingsWindowEntry | "closed" | null;

async function createSettingsWindow(
  main: AppRouter,
  initial: ParsedLocation,
  name: string,
): Promise<CreateSettingsWindowResult> {
  const router = settingsRouter(main, initial);
  const view = window.open("about:blank", name, "popup");
  if (!view) {
    router.history.destroy();
    return null;
  }
  const stopStyles = preparePopoutDocument(view, name);
  const closed = new Promise<"closed">((resolve) => {
    view.addEventListener("pagehide", () => resolve("closed"), { once: true });
  });
  const ready = await Promise.race([popoutStylesLoaded(view.document), closed]);
  if (ready === "closed" || view.closed) {
    stopStyles();
    router.history.destroy();
    return "closed";
  }
  const stopFocus = startWorkspaceFocusIn(view.document);
  const content = createPopoutContainer(view.document);
  const popups = createPopoutContainer(view.document);
  const stopTracking = trackSettingsPopout(view, name, popups);
  let tornDown = false;
  let teardownTimer: number | undefined;
  const finishTeardown = () => {
    if (tornDown) return;
    tornDown = true;
    if (teardownTimer !== undefined) {
      window.clearTimeout(teardownTimer);
      teardownTimer = undefined;
    }
    stopTracking();
    stopStyles();
    stopFocus();
    router.history.destroy();
    if (useSettingsWindow.getState().current === entry) {
      useSettingsWindow.setState({ current: null });
    }
  };
  const entry: SettingsWindowEntry = {
    view,
    name,
    router,
    content,
    popups,
    closing: false,
    finishTeardown,
  };
  view.addEventListener(
    "pagehide",
    () => {
      entry.closing = true;
      stopTracking();
      stopStyles();
      stopFocus();
      // Keep the painted Settings DOM mounted until teardown finishes so macOS's native
      // window-close animation never flashes an emptied frame.
      if (view.closed) {
        finishTeardown();
      } else {
        view.addEventListener("unload", finishTeardown, { once: true });
        teardownTimer = window.setTimeout(finishTeardown, CLOSE_ANIMATION_TEARDOWN_FALLBACK_MS);
      }
    },
    { once: true },
  );
  return entry;
}

type SettingsWindow = SettingsWindowEntry | null;
const useSettingsWindow = create<{ current: SettingsWindow }>(() => ({ current: null }));

/** Intercept desktop Settings destinations once, including menu, sidebar, palette and deep links. */
export function installSettingsWindow(main: AppRouter) {
  const bridge = window.desktopBridge;
  if (!bridge?.allowThreadPopout) return;
  const navigate = main.navigate;
  let opening: Promise<CreateSettingsWindowResult> | undefined;
  let serial = 0;
  main.navigate = async (options) => {
    if (
      typeof options.to !== "string" ||
      !settingsPath.test(options.to) ||
      settingsPath.test(main.state.location.pathname)
    ) {
      return navigate(options);
    }
    const target = main.buildLocation(options as NavigateOptions);
    const current = useSettingsWindow.getState().current;
    const live = current && !current.closing && !current.view.closed ? current : null;
    if (!live && !opening) {
      const name = `matter-settings:${++serial}`;
      opening = bridge
        .allowThreadPopout(name)
        .then(() => createSettingsWindow(main, target, name))
        .catch((error: unknown) => {
          console.warn("Could not open Settings in a separate window", error);
          return null;
        });
      const created = await opening;
      opening = undefined;
      if (created === "closed") return;
      if (!created) return navigate(options);
      const stale = useSettingsWindow.getState().current;
      if (stale && stale !== created) stale.finishTeardown();
      useSettingsWindow.setState({ current: created });
      return;
    }
    const active = live ?? (await opening);
    if (active === "closed") return;
    if (!active || active.closing || active.view.closed) return navigate(options);
    void bridge.revealThreadPopout(active.name);
    if (target.pathname !== "/settings") {
      await active.router.navigate({ href: target.href, state: target.state });
    }
  };
}

export function SettingsWindowHost() {
  const current = useSettingsWindow((state) => state.current);
  const gt = useGT();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an unauthenticated shell cannot keep an authorized settings window
  useEffect(
    () => () => {
      const open = useSettingsWindow.getState().current;
      if (!open) return;
      open.view.close();
      open.finishTeardown();
    },
    [],
  );
  if (!current) return null;
  return createPortal(
    <OwnerWindowContext value={current.view}>
      <PortalContainerContext value={current.popups}>
        <title>{APP_DISPLAY_NAME + " · " + gt`Settings`}</title>
        <ConfirmDialogHost />
        <SharedTooltipProvider>
          <RouterProvider router={current.router} />
        </SharedTooltipProvider>
        <QuitHoldOverlay />
      </PortalContainerContext>
    </OwnerWindowContext>,
    current.content,
  );
}
