import { render } from "../../../test/render";
import type { BotIdentity } from "@t3tools/contracts/matterBots";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { BotAvatar } from "./BotAvatarRenderer";

const grokBot: BotIdentity = {
  providerId: "grok-bot",
  remoteBotId: "bot-alpha",
  accountScopeId: "local",
  name: "Alpha",
  avatar: { kind: "parametric", shape: "squircle", color: "cobalt", seed: "bot-alpha" },
  status: "working",
  unreadCount: 0,
  defaultConversationId: "bot-alpha",
  officialAppUrl: "grokbot://app/v1/prompt?id=bot-alpha",
  metadata: { grokActivity: "thinking" },
};

describe("BotAvatar", () => {
  it("draws Grok Bot Bots as their character with Grok Bot's own activity", async () => {
    await using _screen = await render(<BotAvatar bot={grokBot} size={24} activity="working" />);
    const character = page.getByRole("img", { name: "Alpha (thinking)" });
    await expect.element(character).toBeVisible();
    await expect.element(character).toHaveAttribute("data-slot", "grok-bot-character");
    await expect.element(character).toHaveAttribute("data-shape", "squircle");
    await expect.element(character).toHaveAttribute("data-palette", "cobalt");
  });

  it("falls back to the shared state when the activity shown is not the Bot's own", async () => {
    await using _screen = await render(
      <BotAvatar bot={grokBot} size={16} activity="waiting_for_user" />,
    );
    await expect
      .element(page.getByRole("img", { name: "Alpha (needs attention)" }))
      .toHaveAttribute("data-activity-state", "attention");
  });

  it("straightens only the Matter avatar in the hovered Crew row", async () => {
    const bot = { ...grokBot, providerId: "matter", metadata: {} };
    await using screen = await render(
      <>
        {["Alpha", "Beta"].map((name) => (
          <button key={name} type="button" data-matter-bot-row="">
            <BotAvatar bot={{ ...bot, remoteBotId: name, name }} size={26} activity="idle" />
            {name}
          </button>
        ))}
        <button type="button">Outside</button>
      </>,
    );
    const outside = page.getByRole("button", { name: "Outside" });
    await outside.hover();
    const selector = "[data-matter-bot-avatar]:not([data-paused])";
    await vi.waitFor(() => expect(screen.container.querySelectorAll(selector)).toHaveLength(2));
    const avatars = screen.container.querySelectorAll<HTMLSpanElement>(selector);
    const first = avatars[0]!;
    const second = avatars[1]!;
    const rest = first.innerHTML;
    const other = second.innerHTML;
    await page.getByRole("button", { name: "Alpha" }).hover();
    await expect.element(first).toHaveAttribute("data-attentive");
    await vi.waitFor(() => expect(first.innerHTML).not.toBe(rest));
    expect(second.innerHTML).toBe(other);
    expect(second.hasAttribute("data-attentive")).toBe(false);
    await outside.hover();
    await expect.element(first).not.toHaveAttribute("data-attentive");
  });

  it("keeps other providers on the neutral avatar", async () => {
    await using screen = await render(
      <BotAvatar bot={{ ...grokBot, providerId: "other-bot" }} size={24} activity="working" />,
    );
    await expect.element(page.getByText("A")).toBeVisible();
    expect(screen.container.querySelector('[data-slot="grok-bot-character"]')).toBeNull();
  });
});
