import type { ThreadRunSummary } from "@t3tools/client-runtime/state/models";
import type { MatterBotAssignmentStatus } from "@t3tools/contracts/matterNativeBots";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon, UsersRoundIcon } from "lucide-react";
import { useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { useLiveRefresh } from "../../../hooks/useLiveRefresh";
import { useClientSettings } from "../../../hooks/useSettings";
import { observeIntersection } from "../../../lib/observeIntersection";
import { formatDateTimeTimestamp } from "../../../timestampFormat";
import { requestMatterMessageReveal } from "../../chat/matterMessageReply.matter";
import { Button } from "../../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { useOpenThreadPage } from "../../workflows/WorkflowThreadPane";
import {
  assignmentPending,
  assignmentsForChat,
  type AssignmentChat,
} from "./matterBotAssignments.logic";
import { matterBotsApi, useMatterBotsQuery } from "./matterBotsApi";

interface Props extends AssignmentChat {
  config: MatterApiConfig;
  latestRun: ThreadRunSummary | null | undefined;
}

// The workspace keeps the chat mounted behind a full-width panel.
export function MatterBotAssignments(props: Props) {
  const [visible, setVisible] = useState(false);
  return (
    <div
      className="@container flex shrink-0 justify-center"
      ref={(node) => {
        if (!node) return;
        const doc = node.ownerDocument;
        let inView = false;
        const update = () => setVisible(inView && !doc.hidden);
        const stop = observeIntersection(node, (entry) => {
          inView = entry.isIntersecting;
          update();
        });
        doc.addEventListener("visibilitychange", update);
        return () => {
          stop();
          doc.removeEventListener("visibilitychange", update);
        };
      }}
    >
      {visible && <AssignmentPicker {...props} />}
    </div>
  );
}

function AssignmentPicker(props: Props) {
  const { config, botId, threadRef, sessionId, latestRun } = props;
  const gt = useGT();
  const openThread = useOpenThreadPage();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [refresh, setRefresh] = useState({ revision: 0, pendingId: "", count: 0 });
  const query = useMatterBotsQuery(
    JSON.stringify([
      threadRef,
      botId,
      sessionId,
      latestRun?.runId,
      latestRun?.status,
      refresh.revision,
    ]),
    async (signal) => ({
      ...(await matterBotsApi.assignments(
        config,
        botId,
        threadRef.threadId,
        AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      )),
      sessionId,
    }),
  );
  const rows = assignmentsForChat(props, query.error ? null : query.data);
  const pending = rows.find(assignmentPending);
  const pendingId = pending?.id ?? "";
  const count = pendingId === refresh.pendingId ? refresh.count : 0;
  useLiveRefresh(
    () => {
      if (query.loading) return false;
      setRefresh({ revision: refresh.revision + 1, pendingId, count: count + 1 });
    },
    { intervalMs: pending ? 10_000 * Math.min(count + 1, 3) : null },
  );

  const first = pending ?? rows[0];
  if (!first) return null;
  const states: Record<MatterBotAssignmentStatus, string> = {
    queued: gt`Queued`,
    running: gt({ context: "bot state" })`Working`,
    waiting: gt`Waiting for input`,
    completed: gt`Completed`,
    interrupted: gt`Interrupted`,
    cancelled: gt`Cancelled`,
    failed: gt`Failed`,
    unavailable: gt`Unavailable`,
  };
  return (
    <div className="min-w-0 px-3 pt-1">
      <Popover>
        <PopoverTrigger render={<Button variant="ghost-muted" size="compact" />}>
          <UsersRoundIcon aria-hidden />
          <span className="sr-only">
            <T>Assignments</T>
          </span>
          <span
            className="flex max-w-[min(18rem,65cqw)] items-center gap-1"
            aria-live="polite"
            aria-atomic="true"
          >
            <span className="truncate">@{first.handle}</span>
            <span className="truncate shrink-0">· {states[first.status]}</span>
          </span>
          {rows.length > 1 && <span>+{rows.length - 1}</span>}
          <ChevronDownIcon aria-hidden />
        </PopoverTrigger>
        <PopoverPopup width="lg" padding="compact" touchBackdrop>
          <div className="py-2">
            <PopoverTitle>
              <T>Assignments</T>
            </PopoverTitle>
          </div>
          <ul className="divide-y">
            {rows.map(({ id, name, handle, createdAt, status, answer, target }) => (
              <li key={id} className="space-y-2 py-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="min-w-0">
                    <p className="text-sm font-medium wrap-anywhere">@{handle}</p>
                    <p className="text-xs text-muted-foreground">
                      {states[status]} ·{" "}
                      <time dateTime={createdAt}>
                        {formatDateTimeTimestamp(createdAt, timestampFormat)}
                      </time>
                    </p>
                  </div>
                  {target && (
                    <Button
                      variant="ghost"
                      size="compact"
                      aria-label={gt`Open chat with ${{ name }}`}
                      onClick={() => {
                        requestMatterMessageReveal(target);
                        openThread(target);
                      }}
                    >
                      <T>Open chat</T>
                      <ArrowUpRightIcon aria-hidden />
                    </Button>
                  )}
                </div>
                {status === "completed" && (
                  <p
                    dir="auto"
                    className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap select-text"
                  >
                    {answer ?? gt`Finished without a reply`}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
