import type { MatterChatArtifact } from "@t3tools/contracts/matterChatArtifacts";
import { useGT } from "gt-react";
import { AppWindowIcon, CodeXmlIcon, FileTextIcon, LayoutDashboardIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";

const KIND_ICONS = {
  doc: FileTextIcon,
  html: CodeXmlIcon,
  react: AppWindowIcon,
  ui: LayoutDashboardIcon,
};

interface ArtifactCardProps {
  kind: MatterChatArtifact["kind"];
  title: string;
  version: number;
  /** One line of what the page says. */
  excerpt: string;
  /** Extra words after the version. */
  note?: string | undefined;
  onOpen: () => void;
  share: ReactNode;
  children?: ReactNode;
}

/** What a finished turn leaves in the chat for each artifact it saved, in chats and bot chats. */
export function ArtifactCard({
  kind,
  title,
  version,
  excerpt,
  note,
  onOpen,
  share,
  children,
}: ArtifactCardProps) {
  const gt = useGT();
  const Icon = KIND_ICONS[kind];
  const type =
    kind === "doc"
      ? gt`Document`
      : kind === "html"
        ? gt`HTML page`
        : kind === "ui"
          ? gt`Interactive UI`
          : gt`React app`;
  return (
    <div className="@container w-full" data-matter-artifact-card="">
      <div className="overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs">
        <div className="flex flex-col @md:flex-row @md:items-center">
          <button
            type="button"
            // The Open button is the keyboard's way in; this only widens what a pointer can hit.
            tabIndex={-1}
            className="flex min-w-0 flex-1 items-center gap-3 p-3 text-start"
            onClick={onOpen}
          >
            <span
              className={cn(
                "grid size-10 shrink-0 place-items-center rounded-lg bg-current/10",
                kind === "doc" && "text-(--mk-accent)",
                kind === "html" && "text-(--mk-warning)",
                kind === "react" && "text-(--mk-success)",
                kind === "ui" && "text-info",
              )}
            >
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="line-clamp-2 text-sm font-medium wrap-anywhere">{title}</span>
              {excerpt ? (
                <span className="line-clamp-2 text-xs leading-relaxed wrap-anywhere text-muted-foreground">
                  {excerpt}
                </span>
              ) : null}
              <span className="text-xs text-muted-foreground">
                {[type, gt`Version ${{ version }}`, note].filter(Boolean).join(" · ")}
              </span>
            </span>
          </button>
          <div className="flex shrink-0 items-center gap-2 px-3 pb-3 @md:ps-0 @md:pt-3">
            <Button size="sm" aria-label={gt`Open ${{ title }}`} onClick={onOpen}>
              {gt`Open`}
            </Button>
            {share}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
