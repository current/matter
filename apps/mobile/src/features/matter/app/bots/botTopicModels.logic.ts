import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_BOT_MODEL_BATCH,
  type MatterBotTopic,
  type MatterBotTopicModels,
  type MatterBotTopicModelsResult,
} from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { modelSelectionsEqual } from "@t3tools/shared/model";

import { activeConversation, conversationActivity } from "./botTopics";

type Topic = MatterBotTopicModels["topics"][number];
type Receipt = MatterBotTopicModelsResult["results"][number];
export type ModelStatus = Topic["status"] | Receipt["status"] | "draft" | "pending" | "notSent";
export type ModelRow = Omit<Topic, "status"> & { status: ModelStatus };

export function localModelStatus(
  row: Topic,
  target: ModelSelection,
  original: EnvironmentThreadShell,
  shell: EnvironmentThreadShell | null,
  topic: MatterBotTopic,
  pending: boolean,
  pick: ModelSelection | undefined,
): ModelStatus {
  if (
    !shell ||
    shell.id !== row.threadId ||
    shell.createdAt !== original.createdAt ||
    shell.projectId !== original.projectId ||
    shell.environmentId !== original.environmentId ||
    shell.title !== row.title ||
    original.title !== row.title ||
    !modelSelectionsEqual(row.selection, shell.modelSelection) ||
    !modelSelectionsEqual(row.selection, original.modelSelection)
  )
    return "changed";
  if (shell.settledOverride === "settled" || topic.archived) return "archived";
  if (row.status !== "eligible") return row.status;
  if (shell.handoff?.state === "pending" || shell.handoff?.state === "departing")
    return "unavailable";
  if (pending || (shell.pendingGuestMessageCount ?? 0) > 0) return "pending";
  if (pick && !modelSelectionsEqual(pick, target)) return "draft";
  if (shell.source.activeRunId || activeConversation(conversationActivity(shell, topic)))
    return "busy";
  return "eligible";
}

type Review = {
  review: MatterBotTopicModels;
  rows: readonly ModelRow[];
  selected: readonly ThreadId[];
  single: boolean;
};
export type TopicModelView =
  | { step: "closed" | "loading" | "failed" }
  | (Review & { step: "choose" | "confirm" | "saving" | "results" });

type Query = {
  single?: ThreadId;
  ownsReview: () => boolean;
  current: () => boolean;
  read: (signal: AbortSignal, allowed: () => boolean) => Promise<MatterBotTopicModels>;
  status: (row: Topic, review: MatterBotTopicModels) => ModelStatus;
  apply: (
    review: MatterBotTopicModels,
    ids: readonly ThreadId[],
    signal: AbortSignal,
    allowed: () => boolean,
  ) => Promise<readonly Receipt[]>;
  refresh: () => void;
};

// Advance synchronously. UIKit can deliver two taps against the same render, or keep
// its callbacks after an identical-looking review has replaced this one.
export function createTopicModelPicker(
  initial: TopicModelView,
  publish: (next: TopicModelView) => void,
) {
  let view = initial;
  let active: (Query & { controller: AbortController }) | null = null;
  function show(next: TopicModelView) {
    view = next;
    publish(next);
  }
  function close(expected?: TopicModelView) {
    if (expected && view !== expected) return;
    active?.controller.abort();
    active = null;
    if (view.step !== "closed") show({ step: "closed" });
  }
  return {
    close,
    async open(expected: TopicModelView, query: Query) {
      if (view !== expected || view.step !== "closed") return;
      if (!query.current()) return show({ step: "failed" });
      const controller = new AbortController();
      active = { ...query, controller };
      const { signal } = controller;
      const allowed = () => !signal.aborted && query.current();
      show({ step: "loading" });
      const review = await query.read(signal, allowed).catch(() => null);
      if (signal.aborted) return;
      if (!review || !allowed()) {
        show({ step: "failed" });
        if (allowed()) query.refresh();
        return;
      }
      const rows = review.topics
        .filter((row) => !query.single || query.single === row.threadId)
        .map((row) => ({ ...row, status: query.status(row, review) }));
      if (query.single && rows.length !== 1) return show({ step: "failed" });
      const single = query.single !== undefined;
      show({
        step: single ? "confirm" : "choose",
        review,
        rows,
        single,
        selected: query.single && rows[0]?.status === "eligible" ? [query.single] : [],
      });
    },
    toggle(expected: TopicModelView, id: ThreadId) {
      if (
        !active ||
        expected.step !== "choose" ||
        view.step !== "choose" ||
        expected.rows !== view.rows ||
        !view.rows.some((row) => row.threadId === id && row.status === "eligible")
      )
        return;
      if (!active.current()) return show({ step: "failed" });
      const { selected } = view;
      if (selected.includes(id))
        show({ ...view, selected: selected.filter((item) => item !== id) });
      else if (selected.length < MATTER_BOT_MODEL_BATCH)
        show({ ...view, selected: [...selected, id] });
    },
    review(expected: TopicModelView) {
      if (view !== expected || view.step !== "choose" || !view.selected.length) return;
      if (!active?.current()) return show({ step: "failed" });
      show({ ...view, step: "confirm" });
    },
    edit(expected: TopicModelView) {
      if (view === expected && view.step === "confirm" && !view.single)
        show({ ...view, rows: [...view.rows], step: "choose" });
    },
    async apply(expected: TopicModelView) {
      const query = active;
      if (!query || expected !== view || view.step !== "confirm" || !view.selected.length) return;
      if (!query.current()) return show({ step: "failed" });
      const { review, selected } = view;
      const { signal } = query.controller;
      const saving = { ...view, step: "saving" } as const;
      show(saving);
      const rows = review.topics.filter((row) => selected.includes(row.threadId));
      const checked = rows.map((row) => ({ ...row, status: query.status(row, review) }));
      const ready = rows.filter((_, i) => checked[i]?.status === "eligible");
      // Authorization may finish after a draft or send has appeared. The body is
      // already encoded then, so withhold it as a whole and explain each skipped row.
      const withheld = new Map<ThreadId, ModelStatus>();
      const allowed = () => {
        if (signal.aborted || view !== saving || withheld.size) return false;
        if (!query.current()) {
          for (const row of ready) withheld.set(row.threadId, "notSent");
          return false;
        }
        for (const row of ready) {
          const status = query.status(row, review);
          if (status !== "eligible") withheld.set(row.threadId, status);
        }
        return withheld.size === 0;
      };
      const results = ready.length
        ? await query
            .apply(
              review,
              ready.map((row) => row.threadId),
              signal,
              allowed,
            )
            .catch(() => null)
        : [];
      if (signal.aborted || view !== saving) return;
      // The model update itself can refresh the family before the HTTP receipt arrives.
      if (!query.ownsReview()) return show({ step: "failed" });
      const statuses = withheld.size
        ? withheld
        : new Map(results?.map((row) => [row.threadId, row.status]));
      const fallback = withheld.size ? ("notSent" as const) : ("unconfirmed" as const);
      show({
        ...saving,
        step: "results",
        rows: checked.map((row) =>
          row.status === "eligible"
            ? { ...row, status: statuses.get(row.threadId) ?? fallback }
            : row,
        ),
      });
      query.refresh();
    },
  };
}
