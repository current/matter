/* oxlint-disable shadcn/no-unknown-classes -- the `mfs`, `mts-*` and `mlf` classes come from the fork stylesheets matter/sidebar.css, matter/timeline-sidebar.css and matter/timeline-feed.css, which load outside Tailwind. */
import { render } from "../../../test/render";
import {
  MATTER_ADDON_MANIFESTS,
  type AddonEntry,
  type AddonManifest,
} from "@t3tools/contracts/matterAddons";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import "../../../../../matter/sidebar.css";
import "../../../../../matter/timeline-sidebar.css";
import "../../../../../matter/timeline-feed.css";
import { resetAddonStoreForTests } from "../../addons/addonStore";

const config = vi.hoisted(() => ({ baseUrl: "http://server.test", headers: {} }));
vi.mock(import("../../addons/matterApi"), async (original) => ({
  ...(await original()),
  useMatterApiConfig: () => config,
}));
vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: () => () => Promise.resolve(),
}));

import { AddonsSettingsPanel } from "../../addons/AddonsSettingsPanel";
import { MatterDesignNavItem } from "./matterDesignEntry";

// Review captures beside the test file (gitignored by the runner's screenshot dir); not asserted.
const SHOTS = "__screenshots__";

// The server worker owns the real manifest; this stands in until the branches merge.
const DESIGN_MANIFEST: AddonManifest = {
  id: "matter-design",
  displayName: "Matter Design",
  description:
    "A design canvas beside your chats: agents draw layouts you can edit, comment on and export.",
  icon: "design",
  category: "assistant",
  platformRequirements: { surfaces: ["desktop", "web"] },
  dependencies: [],
  defaultEnabled: false,
  onboarding: {
    prompt: "Do you want a design canvas beside your chats?",
    enableLabel: "Enable Matter Design",
    skipLabel: "Skip",
  },
  settingsRoute: "/settings/addons#addon-matter-design",
  contributions: ["settings", "sidebar-section", "routes", "commands", "agent-tools"],
  experimental: true,
};

async function serve(enabled: boolean): Promise<Disposable> {
  await page.viewport(1000, 800);
  const manifests = [
    ...MATTER_ADDON_MANIFESTS.filter((manifest) => manifest.id !== "matter-design"),
    DESIGN_MANIFEST,
  ];
  const addons: AddonEntry[] = manifests.map((manifest) => {
    const on = manifest.id === "matter-design" && enabled;
    return {
      manifest,
      state: {
        id: manifest.id,
        enabled: on,
        enablementSource: on ? "user" : "default",
        updatedAt: null,
        status: on ? { kind: "connected" } : { kind: "disabled" },
      },
    };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ addons }), {
          headers: { "content-type": "application/json" },
        }),
    ),
  );
  window.localStorage.removeItem("mattr:addons:v1");
  resetAddonStoreForTests();
  return {
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      window.localStorage.removeItem("mattr:addons:v1");
      resetAddonStoreForTests();
    },
  };
}

async function shoot(name: string, element: Element) {
  for (const scheme of ["light", "dark"] as const) {
    document.documentElement.classList.toggle("dark", scheme === "dark");
    await page.screenshot({ path: `${SHOTS}/shell-${name}-${scheme}.png`, element });
  }
  document.documentElement.classList.remove("dark");
}

describe("Matter Design entry points", () => {
  it("shows the sidebar row only while the add-on is on", async () => {
    using _server = await serve(true);
    await using screen = await render(
      <div style={{ width: 260 }}>
        <div hidden>
          <AddonsSettingsPanel />
        </div>
        <div
          className="mfs mts mlf bg-background p-2 text-foreground"
          data-matter-sidebar="timeline"
          data-testid="sidebar"
        >
          <nav className="mts-nav">
            {["Tasks", "Issues", "PRs", "Automations"].map((label) => (
              <button key={label} type="button" className="mts-ni">
                <span>{label}</span>
              </button>
            ))}
            <MatterDesignNavItem className="mts-ni" pathname="/design" go={(to) => to()} />
            <button type="button" className="mts-ni">
              <span>Needs you</span>
            </button>
          </nav>
        </div>
      </div>,
    );
    const row = page.getByRole("button", { name: "Design" });
    await expect.element(row).toBeVisible();
    await expect.element(row).toHaveAttribute("aria-current", "page");
    await shoot("sidebar-entry", screen.getByTestId("sidebar").element());
  });

  it("hides the sidebar row while the add-on is off", async () => {
    using _server = await serve(false);
    await using screen = await render(
      <>
        <AddonsSettingsPanel />
        <MatterDesignNavItem className="mts-ni" pathname="/" go={(to) => to()} />
      </>,
    );
    await expect
      .element(page.getByRole("switch", { name: "Enable Matter Design" }))
      .not.toBeChecked();
    expect(page.getByRole("button", { name: "Design" }).elements()).toHaveLength(0);
    void screen;
  });

  it("lists Matter Design in Settings → Bots and add-ons with its one-line description", async () => {
    using _server = await serve(false);
    await using screen = await render(
      <div className="bg-background p-4 text-foreground" style={{ width: 760 }} data-testid="panel">
        <AddonsSettingsPanel />
      </div>,
    );
    const description = page.getByText("A design canvas beside your chats", { exact: false });
    await expect.element(description).toBeVisible();
    await shoot("addon-card", screen.getByTestId("panel").element());
  });
});
