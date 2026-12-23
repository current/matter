import {
  Outlet,
  RouterProvider,
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  useLocation,
} from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { MatterNativeSettingsShell } from "~/components/matter/nativeMac/MatterNativeSettingsShell";
import { AppearanceSettingsPanel } from "~/components/settings/AppearanceSettingsPanel";
import { SettingsBreadcrumb } from "~/components/settings/SettingsBreadcrumb";
import {
  GeneralSettingsPanel,
  NotificationsSettingsPanel,
} from "~/components/settings/SettingsPanels";
import { SettingsScopeProvider } from "~/components/settings/SettingsScopeContext";
import { useRenderedSettingsPathname } from "~/components/settings/useRenderedSettingsPathname";
import { startMainAppLocationTracking } from "~/components/sidebar/mainAppLocation";
import { SidebarProvider } from "~/components/ui/sidebar";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { startWorkspaceFocus, workspaceAreaProps } from "~/lib/workspaceFocus";
import { act, render } from "../../../test/render";

function createWebSettingsRouter() {
  const rootRoute = createRootRoute({
    component: () => (
      <SidebarProvider defaultOpen>
        <Outlet />
      </SidebarProvider>
    ),
  });

  const threadRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/env-local/thread-1",
    component: () => <p>Active thread view</p>,
  });

  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings",
    beforeLoad: ({ location }) => {
      const normalized = location.pathname.replace(/\/+$/, "");
      if (normalized === "/settings") {
        throw redirect({ to: "/settings/general", replace: true });
      }
    },
    component: function SettingsLayout() {
      const gt = useGT();
      const contentArea = workspaceAreaProps("settings", 1, gt`Settings content`);
      const navPathname = useLocation({ select: (location) => location.pathname });
      const pathname = useRenderedSettingsPathname();
      return (
        <SettingsScopeProvider search={{}} deviceOnly onChange={() => {}}>
          <MatterNativeSettingsShell
            pathname={pathname}
            navPathname={navPathname}
            breadcrumb={<SettingsBreadcrumb pathname={pathname} />}
            actions={null}
          >
            <div {...contentArea} className="flex min-h-0 min-w-0 flex-1 flex-col">
              <Outlet />
            </div>
          </MatterNativeSettingsShell>
        </SettingsScopeProvider>
      );
    },
  });

  const generalRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: "/general",
    component: GeneralSettingsPanel,
  });

  const appearanceRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: "/appearance",
    component: AppearanceSettingsPanel,
  });

  const notificationsRoute = createRoute({
    getParentRoute: () => settingsRoute,
    path: "/notifications",
    component: NotificationsSettingsPanel,
  });

  const routeTree = rootRoute.addChildren([
    threadRoute,
    settingsRoute.addChildren([generalRoute, appearanceRoute, notificationsRoute]),
  ]);

  return createRouter({
    routeTree,
    history: createBrowserHistory(),
    disableGlobalCatchBoundary: true,
  });
}

async function mountWebSettings(initialPath: string) {
  const originalUrl = window.location.href;
  window.history.replaceState(null, "", initialPath);
  const stack = new AsyncDisposableStack();
  stack.defer(() => window.history.replaceState(null, "", originalUrl));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1280, 800);
  const router = createWebSettingsRouter();
  stack.defer(startMainAppLocationTracking(router));
  stack.defer(startWorkspaceFocus(router));
  await router.load();
  const screen = stack.use(await render(<RouterProvider router={router} />, { router: false }));
  return {
    router,
    screen,
    async [Symbol.asyncDispose]() {
      await stack.disposeAsync();
    },
  };
}

it("swaps heading and right content pane when clicking General -> Appearance -> Notifications in web Settings", async () => {
  await using mounted = await mountWebSettings("/settings/general");
  const { screen } = mounted;

  const content = screen.getByRole("region", { name: "Settings content" });
  await expect.element(screen.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
  await expect.element(content.getByText("Language")).toBeVisible();

  await screen.getByRole("button", { name: "Appearance" }).click();
  await vi.waitFor(() => expect(window.location.pathname).toBe("/settings/appearance"));
  await expect.element(screen.getByRole("heading", { level: 1, name: "Appearance" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Appearance" }))
    .toHaveAttribute("aria-current", "page");
  await expect.element(content.getByText("Interface font")).toBeVisible();

  await screen.getByRole("button", { name: "General" }).click();
  await content.getByRole("link", { name: "Notifications" }).click();
  await vi.waitFor(() => expect(window.location.pathname).toBe("/settings/notifications"));
  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Notifications" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "General" }))
    .toHaveAttribute("aria-current", "page");
  await expect.element(content.getByText("In-app notifications")).toBeVisible();

  await screen.getByRole("button", { name: "General" }).click();
  await vi.waitFor(() => expect(window.location.pathname).toBe("/settings/general"));
  await expect.element(screen.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
  await expect.element(content.getByText("Language")).toBeVisible();
});

it("normalizes trailing slashes on web Settings routes and swaps panes on click", async () => {
  await using mounted = await mountWebSettings("/settings/general/");
  const { screen } = mounted;

  const content = screen.getByRole("region", { name: "Settings content" });
  await expect.element(screen.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "General" }))
    .toHaveAttribute("aria-current", "page");

  await screen.getByRole("button", { name: "Appearance" }).click();
  await vi.waitFor(() => expect(window.location.pathname).toBe("/settings/appearance"));
  await expect.element(screen.getByRole("heading", { level: 1, name: "Appearance" })).toBeVisible();
  await expect.element(content.getByText("Interface font")).toBeVisible();
});

it("opens Advanced on Appearance for a search result inside it, and leaves it closed otherwise", async () => {
  await using mounted = await mountWebSettings("/settings/appearance");
  const { screen, router } = mounted;
  await expect.element(screen.getByText("Interface font")).toBeVisible();
  expect(document.getElementById("chat-width")).toBeNull();

  await act(() => router.navigate({ to: "/settings/appearance" as never, hash: "chat-width" }));
  await vi.waitFor(() =>
    expect(document.getElementById("chat-width")).toBe(document.activeElement),
  );
});

it("re-triggers navigation when navPathname is ahead of renderedPathname", async () => {
  await page.viewport(1280, 800);
  const navigateSpy = vi.fn();
  const rootRoute = createRootRoute({
    component: () => (
      <SidebarProvider defaultOpen>
        <SettingsScopeProvider search={{}} deviceOnly onChange={() => {}}>
          <MatterNativeSettingsShell
            pathname="/settings/general"
            navPathname="/settings/appearance"
            breadcrumb={<SettingsBreadcrumb pathname="/settings/general" />}
            actions={null}
          >
            <div>General body</div>
          </MatterNativeSettingsShell>
        </SettingsScopeProvider>
      </SidebarProvider>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createBrowserHistory(),
    disableGlobalCatchBoundary: true,
  });
  const origNavigate = router.navigate.bind(router);
  router.navigate = ((options: Parameters<typeof origNavigate>[0]) => {
    navigateSpy(options);
    return Promise.resolve();
  }) as typeof router.navigate;

  await using screen = await render(<RouterProvider router={router} />, { router: false });
  await screen.getByRole("button", { name: "Appearance" }).click();
  expect(navigateSpy).toHaveBeenCalledWith(expect.objectContaining({ to: "/settings/appearance" }));
});
