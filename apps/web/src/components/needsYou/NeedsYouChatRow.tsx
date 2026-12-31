import { compactAge, timelineRowState } from "@t3tools/client-runtime/matter/timeline-feed";
import { useGT } from "gt-react";
import { MessageCircleIcon } from "lucide-react";

import { ProjectFavicon } from "../ProjectFavicon";
import type { MatterChildItem } from "../sidebar/matter/matterFinalSidebar.logic";
import type { MatterThreadItem } from "../sidebar/matter/matterSidebar.logic";
import { needsLabel } from "../sidebar/matter/MatterTimelineSidebar";
import type { MatterSidebarProject } from "../sidebar/matter/useMatterSidebarModel";
import { Button } from "../ui/button";
import { NeedsYouChatRequest } from "./NeedsYouChatRequest";
import { NeedsYouActions, NeedsYouItem } from "./NeedsYouItem";

export function NeedsYouProjectMark({ project }: { project: MatterSidebarProject | undefined }) {
  return project ? (
    <ProjectFavicon project={project.group} className="size-5" />
  ) : (
    <MessageCircleIcon className="size-5" />
  );
}

/** A chat with a question or approval, a subagent's included, or a failed or blocked run. */
export function NeedsYouChatRow({
  item,
  asking,
  project,
  host,
  nowMs,
  selected,
  canOperate,
  onSelect,
  onOpen,
}: {
  readonly item: MatterThreadItem;
  /** Its subagent that asks, when the chat itself doesn't. */
  readonly asking: MatterChildItem | undefined;
  readonly project: MatterSidebarProject | undefined;
  readonly host: string | null;
  readonly nowMs: number;
  readonly selected: boolean;
  readonly canOperate: boolean;
  readonly onSelect: () => void;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const state = timelineRowState(item, {
    childNeedsYou: asking !== undefined,
    sort: "updated",
    nowMs,
  });
  const failed = state.tone !== "needs";
  const blocked = state.tone === "needs" && state.kind === "blocked";
  const open = (primary: boolean) => (
    <Button
      variant={primary ? "default" : "outline"}
      size="sm"
      data-mbi-primary={primary ? "" : undefined}
      onClick={onOpen}
    >
      {gt`Open chat`}
    </Button>
  );
  const fallback = (
    <>
      <div data-mbi-body="">
        <p data-mbi-reason="">
          {failed
            ? gt`Its last run failed. Open the chat to see why.`
            : blocked
              ? gt`The agent was not allowed to do something. Open the chat to see what.`
              : gt`Open the chat to answer it.`}
        </p>
      </div>
      <NeedsYouActions>{open(true)}</NeedsYouActions>
    </>
  );
  const target = asking ?? item;
  return (
    <NeedsYouItem
      id={item.key}
      lead={<NeedsYouProjectMark project={project} />}
      name={item.projectName ?? gt`No project`}
      host={host}
      age={compactAge(item.activityAt, nowMs)}
      title={item.title}
      kind={failed ? gt`Failed` : needsLabel(state.kind, gt, state.count)}
      tone={failed ? "danger" : undefined}
      detail={asking?.title ?? null}
      selected={selected}
      onSelect={onSelect}
    >
      {failed || blocked || target.cloud != null ? (
        fallback
      ) : (
        <NeedsYouChatRequest
          environmentId={target.ref.environmentId}
          threadId={target.ref.threadId}
          canOperate={canOperate}
          note={asking ? gt`Asked in ${{ chat: asking.title }}` : null}
          utilities={open(false)}
          fallback={fallback}
        />
      )}
    </NeedsYouItem>
  );
}
