import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotMemoryLine } from "@t3tools/contracts/matterBotCards";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState } from "react";

import { useOpenThreadPage } from "../../../workflows/WorkflowThreadPane";
import { memoryFileTitle, memoryLineText } from "../matterBotMemoryLines.logic";
import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";

type LineAction = "keep" | "forget" | "undo";

/** Lines shown before Show all; a long upkeep would otherwise fill the chat. */
const COLLAPSED_LINES = 5;

/**
 * Opens a line where it lives: the memory editor at it, or the chat message it came from. With
 * no line, the memory editor as it last was.
 */
function useOpenMemoryLine(botId: string, environmentId: EnvironmentId) {
  const navigate = useNavigate();
  const openThread = useOpenThreadPage();
  return (item?: MatterBotMemoryLine) => {
    if (item?.path.startsWith("message/")) {
      const thread = item.link ? parseThreadLinkHref(item.link) : null;
      if (thread?.environmentId)
        openThread({ environmentId: thread.environmentId, threadId: thread.threadId });
      return;
    }
    void navigate({
      to: "/bots/matter/$botId",
      params: { botId },
      search: {
        environmentId,
        tab: "memory",
        ...(item ? { file: item.path, line: item.part + 1 } : {}),
      },
    });
  };
}

/** Acts on one line, remembering which, so only its button shows the wait. */
function useLineActions(act: BotCardViewProps<"learned" | "memory">["act"]) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const run = async (action: LineAction, ids?: readonly string[]) => {
    setBusyId(ids?.[0] ?? "");
    await act({ action, ...(ids ? { ids } : {}) });
    setBusyId(null);
  };
  return { busyId, run };
}

function LineMark({ state }: { readonly state: MatterBotMemoryLine["state"] }) {
  const gt = useGT();
  switch (state) {
    case "open":
      return null;
    case "kept":
      return (
        <span data-mbc-picked="">
          <CheckIcon aria-hidden />
          <span data-mbc-picked-label="">{gt({
            context: "a memory line the user kept",
          })`Kept`}</span>
        </span>
      );
    case "forgotten":
      return (
        <span data-mbc-memory-mark="">
          {gt({ context: "a memory line the user removed" })`Forgotten`}
        </span>
      );
    case "gone":
      return (
        <span data-mbc-memory-mark="">
          {gt({ context: "a memory line that was edited or removed elsewhere" })`No longer there`}
        </span>
      );
  }
}

function MemoryRows({
  items,
  label,
  actions,
  busyId,
  onOpen,
  onAct,
}: {
  readonly items: readonly MatterBotMemoryLine[];
  readonly label: string;
  readonly actions: { readonly keep: boolean; readonly forget: boolean; readonly undo: boolean };
  readonly busyId: string | null;
  readonly onOpen: (item: MatterBotMemoryLine) => void;
  readonly onAct: (action: LineAction, item: MatterBotMemoryLine) => void;
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, COLLAPSED_LINES);
  return (
    <>
      <ul data-mbc-rows="" data-mbc-memory="" aria-label={label}>
        {shown.map((item) => {
          const text = memoryLineText(item.line);
          const previous = item.previous ? memoryLineText(item.previous) : null;
          const open = item.state === "open";
          return (
            <li key={item.id} data-mbc-row="" data-mbc-memory-state={item.state}>
              <span data-mbc-row-text="">
                <button
                  type="button"
                  data-mbc-row-open=""
                  data-mbc-memory-line=""
                  dir="auto"
                  onClick={() => onOpen(item)}
                >
                  {text}
                </button>
                <span data-mbc-row-meta="">
                  <span dir="auto">{memoryFileTitle(item.path, gt)}</span>
                </span>
                {previous ? (
                  <span data-mbc-memory-previous="" dir="auto">
                    {gt({
                      context: "what a changed memory line said before",
                    })`was “${{ previous }}”`}
                  </span>
                ) : null}
              </span>
              <span data-mbc-row-end="">
                {open && (actions.keep || actions.forget) ? (
                  <span data-mbc-row-actions="">
                    {actions.forget ? (
                      <CardButton
                        data-mbc-ink="danger"
                        disabled={busyId !== null}
                        busy={busyId === item.id}
                        aria-label={gt`Forget “${{ line: text }}”`}
                        onClick={() => onAct("forget", item)}
                      >
                        {gt({
                          context: "button that removes a line from the bot's memory",
                        })`Forget`}
                      </CardButton>
                    ) : null}
                    {actions.keep ? (
                      <CardButton
                        disabled={busyId !== null}
                        aria-label={gt`Keep “${{ line: text }}”`}
                        onClick={() => onAct("keep", item)}
                      >
                        {gt({ context: "button that keeps a line in the bot's memory" })`Keep`}
                      </CardButton>
                    ) : null}
                  </span>
                ) : (
                  <span data-mbc-row-actions="">
                    <LineMark state={item.state} />
                    {actions.undo && (item.state === "kept" || item.state === "forgotten") ? (
                      <CardButton
                        variant="quiet"
                        disabled={busyId !== null}
                        busy={busyId === item.id}
                        aria-label={
                          item.state === "forgotten"
                            ? gt`Undo forgetting “${{ line: text }}”`
                            : gt`Undo keeping “${{ line: text }}”`
                        }
                        onClick={() => onAct("undo", item)}
                      >
                        {gt({ context: "button that takes back keep or forget" })`Undo`}
                      </CardButton>
                    ) : null}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {items.length > COLLAPSED_LINES ? (
        <button
          type="button"
          data-mbc-more=""
          data-scroll-anchor-ignore
          aria-expanded={all}
          onClick={() => setAll((value) => !value)}
        >
          {all ? gt`Show fewer lines` : gt`Show all ${{ count: items.length }} lines`}
        </button>
      ) : null}
    </>
  );
}

/**
 * What memory upkeep added or changed, posted by the host once the run ended. Keep and Forget act
 * per line and tell the bot nothing; Forget removes the line from its file.
 */
export function LearnedCard({
  card,
  actions,
  busy,
  act,
  botId,
  environmentId,
}: BotCardViewProps<"learned">) {
  const gt = useGT();
  const openLine = useOpenMemoryLine(botId, environmentId);
  const { items, more } = card.payload;
  const open = items.filter((item) => item.state === "open");
  const lines = useLineActions(act);
  const keepAll = actions.includes("keep") && open.length > 1;
  const decided = open.length < items.length;
  return (
    <>
      <div data-mbc-body="">
        <MemoryRows
          items={items}
          label={gt`Lines the bot learned`}
          actions={{
            keep: actions.includes("keep"),
            forget: actions.includes("forget"),
            undo: actions.includes("undo"),
          }}
          busyId={busy ? (lines.busyId ?? "") : null}
          onOpen={openLine}
          onAct={(action, item) => void lines.run(action, [item.id])}
        />
      </div>
      {more || keepAll ? (
        <CardFooter
          leading={
            more ? (
              <CardButton variant="quiet" onClick={() => openLine()}>
                {gt`${{ count: more }} more in memory`}
              </CardButton>
            ) : null
          }
        >
          {keepAll ? (
            <CardButton
              variant="primary"
              disabled={busy !== null}
              busy={busy === "keep" && lines.busyId === ""}
              onClick={() => void lines.run("keep")}
            >
              {decided
                ? gt({ context: "button that keeps the lines not yet decided" })`Keep the rest`
                : gt({ context: "button that keeps every line the bot learned" })`Keep all`}
            </CardButton>
          ) : null}
        </CardFooter>
      ) : null}
    </>
  );
}

/** What the bot's memory search found, each passage opening where it lives. */
export function MemoryCard({
  card,
  actions,
  busy,
  act,
  botId,
  environmentId,
}: BotCardViewProps<"memory">) {
  const gt = useGT();
  const openLine = useOpenMemoryLine(botId, environmentId);
  const lines = useLineActions(act);
  return (
    <div data-mbc-body="">
      <MemoryRows
        items={card.payload.items}
        label={gt`Passages from memory`}
        actions={{
          keep: false,
          forget: actions.includes("forget"),
          undo: actions.includes("undo"),
        }}
        busyId={busy ? (lines.busyId ?? "") : null}
        onOpen={openLine}
        onAct={(action, item) => void lines.run(action, [item.id])}
      />
    </div>
  );
}
