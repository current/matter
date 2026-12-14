/* oxlint-disable shadcn/no-unknown-classes -- the `mbc-*` classes come from the fork stylesheet matter/bot-chat.css, which loads outside Tailwind. */
import { useGT } from "gt-react";
import { use } from "react";

import { formatWorkspaceRelativePath } from "../../../../filePathDisplay";
import type { PendingApproval } from "../../../../session-logic";
import { TimelineRowCtx } from "../../../chat/timelineRowContext";
import { MatterBotChatPresentationCtx } from "./botChatPresentation";

/** Project-relative, as the rest of Matter shows paths; the tail only for a path outside it. */
function shortPath(path: string, workspaceRoot: string | undefined): string {
  const relative = formatWorkspaceRelativePath(path, workspaceRoot);
  if (!relative.startsWith("/")) return relative;
  const parts = relative.split("/").filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : relative;
}

function fileName(path: string): string {
  return path.split(/[\\/]/).findLast(Boolean) ?? path;
}

/**
 * In a bot chat, a request reads as the bot asking in a sentence ("Rex wants to edit math.ts"),
 * with what it names under it; null everywhere else, where upstream's label stands.
 */
export function useBotApprovalLabel(approval: PendingApproval) {
  const gt = useGT();
  const presentation = use(MatterBotChatPresentationCtx);
  const { workspaceRoot } = use(TimelineRowCtx);
  if (!presentation || approval.pushHooks) return null;
  const name = presentation.bot.name;
  const detail = approval.detail?.trim() || null;
  let title: string;
  let shown = detail;
  switch (approval.requestKind) {
    case "file-change":
      title = detail
        ? gt`${{ name }} wants to edit ${{ file: fileName(detail) }}`
        : gt`${{ name }} wants to edit a file`;
      shown = detail ? shortPath(detail, workspaceRoot) : null;
      break;
    case "file-read":
      title = detail
        ? gt`${{ name }} wants to read ${{ file: fileName(detail) }}`
        : gt`${{ name }} wants to read a file`;
      shown = detail ? shortPath(detail, workspaceRoot) : null;
      break;
    case "command":
      title = gt`${{ name }} wants to run a command`;
      break;
    case "mcp-elicitation":
      title = approval.appName
        ? gt`${{ name }} wants to use ${{ app: approval.appName }}`
        : gt`${{ name }} wants to use an app`;
      break;
    case "permission":
      title = gt`${{ name }} asks for permission`;
      break;
  }
  return (
    <span className="mbc-approval">
      <span className="mbc-approval-title">{title}</span>
      {shown ? <span className="mbc-approval-detail">{shown}</span> : null}
    </span>
  );
}
