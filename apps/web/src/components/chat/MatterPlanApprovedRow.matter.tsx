import { approvedPlanMarkdown } from "@t3tools/client-runtime/matter/plan-approval";
import { parseMatterPlanOverview } from "@t3tools/client-runtime/matter/plan-parser";
import { stripDisplayedPlanMarkdown } from "@t3tools/shared/proposedPlanText";
import { useGT } from "gt-react";
import { ChevronRightIcon, ListChecksIcon } from "lucide-react";
import { use, useState } from "react";

import ChatMarkdown from "../ChatMarkdown";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { MessageAuthorHeading } from "./TimelineRowParts";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

/** The message a plan's approval sends: "Approved the plan", which opens the plan it approved. */
export function MatterPlanApprovedRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const plan = approvedPlanMarkdown(row.message.text);
  if (plan === null) return null;
  const title =
    parseMatterPlanOverview(plan).title ?? gt({ context: "noun, an agent's proposed plan" })`Plan`;
  return (
    <div className="flex flex-col items-end" data-matter-user-row="" data-matter-plan-approved="">
      <div
        className="min-w-0 max-w-[80%] rounded-2xl bg-message text-message-foreground"
        data-user-message-bubble=""
      >
        <MessageAuthorHeading>{gt`You`}</MessageAuthorHeading>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className="flex min-w-0 items-center gap-1.5 rounded-2xl px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ListChecksIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{gt`Approved the plan`}</span>
          <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <ChatMarkdown
              text={stripDisplayedPlanMarkdown(plan)}
              cwd={ctx.markdownCwd}
              environmentId={ctx.activeThreadEnvironmentId}
              threadRef={ctx.threadRef ?? undefined}
              isStreaming={false}
              headingLevelOffset={2}
            />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
