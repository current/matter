import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import "../../../index.css";
import { useMatterHiddenUsageMeters } from "./matterSidebarStore";

const PRIMARY = EnvironmentId.make("local");

const provider = (instanceId: string, driver: string, usedPercent: number) =>
  ({
    instanceId,
    driver,
    displayName: instanceId,
    enabled: true,
    usageLimits: {
      checkedAt: "2026-03-10T15:00:00.000Z",
      windows: [{ id: "weekly", kind: "weekly", label: "Weekly", usedPercent }],
    },
  }) as unknown as ServerProvider;

vi.mock(import("../../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => PRIMARY,
  useEnvironmentProviders: () =>
    new Map([
      [
        PRIMARY,
        [
          provider("claudeAgent", "claudeAgent", 68),
          provider("codex-max", "codex", 10),
          provider("antigravity", "antigravity", 90),
        ],
      ],
    ]),
}));

import { MatterSidebarSettings, MatterUsageMetersSetting } from "./MatterSidebarSettings";

function HiddenMeters() {
  const [hidden] = useMatterHiddenUsageMeters();
  return <output data-testid="hidden">{hidden.join(",")}</output>;
}

describe("Sidebar settings", () => {
  it("hides and shows a provider's meter on this device, keeping at least one", async () => {
    window.localStorage.clear();
    await using _screen = await render(
      <>
        <MatterUsageMetersSetting />
        <HiddenMeters />
      </>,
    );
    const codex = page.getByRole("checkbox", { name: /^Codex/ });
    await expect.element(codex).toBeChecked();
    await expect.element(page.getByText("90% left")).toBeVisible();
    await expect.element(page.getByText("32% left")).toBeVisible();
    await expect.element(page.getByText("10% left")).toBeVisible();

    await codex.click();
    await expect.element(codex).not.toBeChecked();
    await expect.element(page.getByTestId("hidden")).toHaveTextContent("codex");

    await page.getByRole("checkbox", { name: /^Antigravity/ }).click();
    await expect.element(page.getByRole("checkbox", { name: /^Claude/ })).toBeDisabled();

    await page.getByRole("button", { name: "Show every usage meter" }).click();
    await expect.element(codex).toBeChecked();
    await expect.element(page.getByTestId("hidden")).toHaveTextContent("");
    window.localStorage.clear();
  });

  it("has no layout choice, Timeline being the only sidebar", async () => {
    window.localStorage.clear();
    await using _screen = await render(<MatterSidebarSettings />);
    await expect.element(page.getByRole("switch", { name: "Show active subagents" })).toBeChecked();
    await expect.element(page.getByText("Sidebar layout")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Default" })).not.toBeInTheDocument();
  });
});
