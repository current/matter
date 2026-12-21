import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import type { MatterBotArtifact, MatterBotArtifactTurn } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  AppWindowIcon,
  ChevronRightIcon,
  CodeXmlIcon,
  FileTextIcon,
  LayoutDashboardIcon,
} from "lucide-react";
import { createContext, use } from "react";

import { cn } from "../../../lib/utils";

interface TurnCard {
  item: MatterBotArtifact;
  turn: MatterBotArtifactTurn;
}

export function artifactCardsByRun(items: readonly MatterBotArtifact[] | undefined) {
  const result = new Map<string, TurnCard[]>();
  for (const item of items ?? []) {
    for (const turn of item.turns ?? []) {
      const cards = result.get(turn.runId) ?? [];
      cards.push({ item, turn });
      result.set(turn.runId, cards);
    }
  }
  return result;
}

export const ArtifactChatContext = createContext<{
  cards: ReadonlyMap<string, readonly TurnCard[]>;
  editing: boolean;
  onOpen: (item: MatterBotArtifact, version: number, origin?: "files") => void;
} | null>(null);

const icons = {
  doc: FileTextIcon,
  html: CodeXmlIcon,
  react: AppWindowIcon,
  ui: LayoutDashboardIcon,
};

export function MatterArtifactTurnCards({ runId }: { runId: string | null | undefined }) {
  const chat = use(ArtifactChatContext);
  const cards = runId && chat?.cards.get(runId);
  if (!chat || !cards) return null;
  return (
    <div className="my-3 flex max-w-xl flex-col gap-2">
      {cards.map(({ item, turn }) => (
        <ArtifactCard key={item.id} item={item} turn={turn} />
      ))}
    </div>
  );
}

function ArtifactCard({ item, turn }: TurnCard) {
  const gt = useGT();
  const chat = use(ArtifactChatContext);
  if (!chat) return null;
  const Icon = icons[item.kind];
  const newer = item.version > turn.version;
  const excerpt = extractReplyExcerpt(turn.excerpt, 180);
  return (
    <div className="overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs">
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-3 p-3 text-start hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => chat.onOpen(item, turn.version)}
      >
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-lg bg-current/10",
            item.kind === "doc" && "text-(--mk-accent)",
            item.kind === "html" && "text-(--mk-warning)",
            item.kind === "react" && "text-(--mk-success)",
            item.kind === "ui" && "text-info",
          )}
        >
          <Icon className="size-5" aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-sm font-medium">{turn.title}</span>
          {excerpt && (
            <span className="line-clamp-2 text-xs leading-relaxed break-words text-muted-foreground">
              {excerpt}
            </span>
          )}
          <span className="text-xs text-muted-foreground">
            {item.kind === "doc"
              ? gt`Document`
              : item.kind === "html"
                ? gt`HTML page`
                : item.kind === "ui"
                  ? gt`Interactive UI`
                  : gt`React app`}{" "}
            · {gt`Version ${{ version: turn.version }}`}
            {item.botReadOnly ? <> · {gt`Read-only for bot`}</> : null}
          </span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {chat.editing || newer ? (
        <button
          type="button"
          className="w-full border-t px-3 py-2 text-start text-xs font-medium hover:bg-accent/50"
          onClick={() => chat.onOpen(item, item.version)}
        >
          {chat.editing
            ? gt`Return to draft`
            : gt`Open latest version (${{ version: item.version }})`}
        </button>
      ) : null}
    </div>
  );
}
