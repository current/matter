import { ProjectId, RuntimeRequestId, ThreadId, type MatterDecision } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import "../../index.css";
import { MatterDecisionRow, type DecisionInput } from "./MatterDecisionRow";
import { useDecisionKeys } from "./MatterDecisionInbox";

const item: MatterDecision = {
  id: "port",
  revision: "r1",
  source: { kind: "prose_decision", runId: "run", itemId: "item" },
  rootThreadId: ThreadId.make("thread"),
  targetThreadId: ThreadId.make("thread"),
  projectId: ProjectId.make("p"),
  sourceAnchor: "message",
  createdAt: "1",
  updatedAt: "2",
  headline: "Delegate the #59890 port or wait for upstream?",
  contextLine: "The port brings side questions to Matter.",
  sourceExcerpt: "Should I delegate the #59890 port or wait for upstream?",
  options: [
    { id: "one", label: "Delegate port", replyText: "Delegate the #59890 port." },
    { id: "two", label: "Wait", replyText: "Wait for upstream on #59890." },
  ],
  selectionMode: "single",
  freeformAllowed: true,
  urgency: "optional",
  snoozedUntil: null,
  dismissed: false,
  pendingDispatch: null,
  failedDraft: null,
  allowedActions: ["reply", "snooze", "dismiss", "open"],
};
function setup() {
  const onAct = vi.fn(async (_input: DecisionInput) => true);
  const onAnswer = vi.fn(async (_text: string) => true);
  const onOpen = vi.fn();
  const onArchive = vi.fn(async () => true);
  function List({ rows, dark = false }: { rows: readonly MatterDecision[]; dark?: boolean }) {
    const [selected, setSelected] = useState(0);
    const root = useDecisionKeys();
    return (
      <div ref={root} className={dark ? "dark" : ""} style={{ width: 410 }}>
        {rows.map((row, i) => (
          <MatterDecisionRow
            key={row.id}
            item={row}
            thread="Matter · Side questions"
            selected={i === selected}
            onSelect={() => setSelected(i)}
            onArchive={onArchive}
            onAct={onAct}
            onAnswer={onAnswer}
            onOpen={onOpen}
          />
        ))}
      </div>
    );
  }
  return { List, onAct, onAnswer, onOpen, onArchive };
}
it("previews the exact reply, expands the source and exposes Undo only for a pending send", async () => {
  const { List, onAct } = setup();
  await using screen = await render(<List rows={[item]} />);
  const pick = page.getByRole("button", { name: "Delegate port" });
  const height = screen.container.querySelector("article")!.clientHeight;
  await pick.hover();
  await expect.element(page.getByRole("tooltip")).toHaveTextContent("Delegate the #59890 port.");
  expect(screen.container.querySelector("article")!.clientHeight).toBe(height);
  await page.getByRole("button", { name: item.headline }).click();
  await expect.element(page.getByText(item.sourceExcerpt)).toBeVisible();
  await pick.click();
  expect(onAct).toHaveBeenCalledWith({ action: "reply", optionIds: ["one"] });
  await screen.rerender(
    <List
      rows={[
        {
          ...item,
          pendingDispatch: { id: "send", sendAt: "3" },
          allowedActions: ["undo", "send_now"],
        },
      ]}
    />,
  );
  await page.getByRole("button", { name: "Undo" }).click();
  expect(onAct).toHaveBeenLastCalledWith({ action: "undo", pendingId: "send" });
});
it("keeps the fifth choice and submits selected phases without overflowing in either theme", async () => {
  const { List, onAct } = setup();
  const phases: MatterDecision = {
    ...item,
    selectionMode: "multi",
    options: Array.from({ length: 5 }, (_, i) => ({
      id: String(i),
      label: "Phase " + (i + 1),
      replyText: "Implement phase " + (i + 1),
    })),
  };
  await using screen = await render(<List rows={[phases]} />);
  await page.getByRole("button", { name: "Choose…" }).click();
  await page.getByRole("checkbox", { name: "Phase 5" }).click();
  await page.getByRole("checkbox", { name: "Phase 2" }).click();
  for (const dark of [true, false]) {
    await screen.rerender(<List rows={[phases]} dark={dark} />);
    const row = screen.container.querySelector("article")!;
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
  }
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect(onAct).toHaveBeenCalledWith({ action: "reply", optionIds: ["4", "1"] });
});
it("navigates safely, sends native provider values only by click, and restores snoozed or dismissed rows", async () => {
  const { List, onAct, onAnswer, onOpen } = setup();
  const native: MatterDecision = {
    ...item,
    id: "native",
    source: { kind: "user_input", requestId: RuntimeRequestId.make("request"), questionId: "q" },
    allowedActions: ["answer"],
    options: [{ id: "native", label: "Default", replyText: "provider_value" }],
  };
  await using screen = await render(<List rows={[item, native]} />);
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  screen.container.append(menu);
  await userEvent.keyboard("e");
  expect(onOpen).not.toHaveBeenCalled();
  menu.hidden = true;
  await userEvent.keyboard("j1e");
  menu.remove();
  expect(onAnswer).not.toHaveBeenCalled();
  expect(onOpen).toHaveBeenCalledOnce();
  await page.getByRole("button", { name: "Default" }).click();
  expect(onAnswer).toHaveBeenCalledWith("provider_value");
  await userEvent.keyboard("k2s");
  expect(onAct).toHaveBeenCalledWith({ action: "reply", optionIds: ["two"] });
  expect(onAct).toHaveBeenCalledWith({ action: "snooze" });
  await screen.rerender(
    <List
      rows={[
        { ...item, snoozedUntil: "4", allowedActions: ["unsnooze"] },
        { ...native, dismissed: true, allowedActions: ["restore"] },
      ]}
    />,
  );
  await page.getByRole("button", { name: "Unsnooze" }).click();
  await page.getByRole("button", { name: "Restore" }).click();
  expect(onAct).toHaveBeenCalledWith({ action: "unsnooze" });
  expect(onAct).toHaveBeenCalledWith({ action: "restore" });
});

it("keeps live blockers visible and offers archive or keep open for a merged PR", async () => {
  const { List, onArchive, onAct } = setup();
  const blockers = ["secret_request", "link_request", "proposed_plan"].map(
    (kind) =>
      ({
        ...item,
        id: kind,
        source: { kind },
        allowedActions: ["open", "snooze"],
      }) as MatterDecision,
  );
  await using screen = await render(<List rows={blockers} />);
  await expect.element(page.getByRole("button", { name: "Dismiss" })).not.toBeInTheDocument();
  expect(page.getByRole("button", { name: "Snooze 1h" }).elements()).toHaveLength(3);
  const merged: MatterDecision = {
    ...item,
    id: "merged",
    source: { kind: "merge_settle" },
    sourceAnchor: "42",
    allowedActions: ["open", "snooze", "dismiss"],
  };
  await screen.rerender(<List rows={[merged]} />);
  await page.getByRole("button", { name: "Settle" }).click();
  expect(onArchive).toHaveBeenCalledOnce();
  await page.getByRole("button", { name: "Keep open" }).click();
  expect(onAct).toHaveBeenCalledWith({ action: "dismiss" });
});
