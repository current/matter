import { describe, expect, it } from "vite-plus/test";

import { extractLatestAssistantMessage } from "./VoiceBriefingCoordinator";

type Projection = NonNullable<Parameters<typeof extractLatestAssistantMessage>[0]>;

const projection = (...messages: Array<[runId: string, role: string, text: string]>) =>
  ({
    messages: messages.map(([runId, role, text]) => ({ runId, role, text })),
  }) as unknown as Projection;

describe("extractLatestAssistantMessage", () => {
  const chat = projection(
    ["run-1", "assistant", "The deploy went out."],
    ["run-2", "user", "Now roll it back"],
  );

  it("takes the chat's latest answer", () => {
    expect(extractLatestAssistantMessage(chat)).toBe("The deploy went out.");
  });

  it("quotes only the failed run's own words, never an earlier run's answer", () => {
    expect(extractLatestAssistantMessage(chat, "run-2")).toBeNull();
    expect(extractLatestAssistantMessage(chat, null)).toBeNull();
    expect(
      extractLatestAssistantMessage(
        projection(
          ["run-1", "assistant", "The deploy went out."],
          ["run-2", "assistant", "Rolling back now."],
        ),
        "run-2",
      ),
    ).toBe("Rolling back now.");
  });
});
