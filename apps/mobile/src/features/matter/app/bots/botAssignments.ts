import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  matterBotMainThreadId,
  MatterBotAssignments,
  type MatterBotAssignment,
} from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";

type Source = ScopedThreadRef & { readonly botId: string; readonly session: string };
const decode = Schema.decodeUnknownSync(MatterBotAssignments);

function checkedAssignments(source: Source, response: unknown) {
  const page = decode(response);
  if (
    page.environmentId !== source.environmentId ||
    page.threadId !== source.threadId ||
    page.botId !== source.botId
  )
    return [];

  return page.assignments
    .filter(
      (item) =>
        item.sourceThreadId === source.threadId &&
        item.botId !== source.botId &&
        item.threadId === matterBotMainThreadId(item.botId),
    )
    .map((item) => ({
      ...item,
      answer: item.status === "completed" ? item.answer?.trim() || null : null,
    }));
}

/** One visible conversation. Nothing wakes an idle chat when the last assignment settles. */
export function watchBotAssignments(
  source: Source,
  read: (signal: AbortSignal) => Promise<unknown>,
  currentSession: () => string | null,
  publish: (items: readonly MatterBotAssignment[]) => void,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = 3_000;
  const current = () => !controller.signal.aborted && currentSession() === source.session;
  async function refresh() {
    if (!current()) return;
    let items;
    try {
      items = checkedAssignments(source, await read(controller.signal));
    } catch {
      // Older hosts do not have this read. Never keep a previous answer on a rejected read.
      if (current()) publish([]);
      return;
    }
    if (!current()) return;
    publish(items);
    if (
      items.some(
        ({ status }) => status === "queued" || status === "running" || status === "waiting",
      )
    ) {
      timer = setTimeout(() => void refresh(), delay);
      delay = Math.min(30_000, delay * 2);
    }
  }
  void refresh();
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}
