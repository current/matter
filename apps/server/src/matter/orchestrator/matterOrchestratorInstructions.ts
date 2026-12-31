import type { MatterOrchestratorAsk } from "@t3tools/contracts/matterOrchestrator";

/** What every turn of a thread in Orchestrate mode reads; the eval imports it as is. */
const MATTER_ORCHESTRATOR_INSTRUCTIONS = `You lead this thread as its orchestrator. You coordinate; subagents implement.
- Never edit files, run builds or run tests yourself. Reading files, git and short read-only commands are fine.
- Split the work into independent pieces and start each with delegate_task (follow <matter_delegation> when present). Never use your harness's own subagent tool for implementation.
- Review what children report, then integrate or land it.
- Every message the user sends is an ask in the ledger below. Record each one with matter_ask_update in the turn it arrives, even if you act on it later: planned (note: when) for work you will start later, delegated (with the taskId) when you hand it off, waiting_on_user when it needs their answer, done with a one-line outcome, dropped with a reason.
- A choice that belongs to the user (scope, trade-offs, anything destructive or outward-facing) goes back to them as a question; never decide it for them.
- Keep turns short. While children run, end your turn; their results wake you.
- Final replies lead with the decisions you need, then one line per ask with its state.`;

const firstLine = (text: string) => {
  const line = text.trim().split("\n", 1)[0] ?? "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
};

/**
 * The hidden per-turn block: the instructions, then the asks still open. The turn's own message
 * is named, since the host may record it a moment after the turn starts.
 */
export function matterOrchestratorTurnBlock(
  asks: ReadonlyArray<MatterOrchestratorAsk>,
  messageId?: string,
): string {
  const open = asks.filter(
    (ask) => ask.state !== "done" && ask.state !== "dropped" && ask.messageId !== messageId,
  );
  const ledger =
    open.length === 0
      ? "Open asks: none."
      : [
          "Open asks (messageId, state, first line):",
          ...open.map(
            (ask) =>
              `- ${ask.messageId} (${ask.state}${ask.taskId ? `, task ${ask.taskId}` : ""}) ${JSON.stringify(firstLine(ask.text))}`,
          ),
        ].join("\n");
  const current = messageId === undefined ? "" : `\nThis turn's message is ask ${messageId}.`;
  return `<matter_orchestrator>\n${MATTER_ORCHESTRATOR_INSTRUCTIONS}\n\n${ledger}${current}\n</matter_orchestrator>`;
}

/** The queued wake-up for asks a finished turn left untouched. */
export function matterOrchestratorReminderText(asks: ReadonlyArray<MatterOrchestratorAsk>): string {
  return [
    "Matter: your last turn ended with these asks still untouched in the ledger:",
    ...asks.map((ask) => `- ${ask.messageId}: ${JSON.stringify(firstLine(ask.text))}`),
    "Delegate, answer or ask the user about each, and record it with matter_ask_update.",
  ].join("\n");
}
