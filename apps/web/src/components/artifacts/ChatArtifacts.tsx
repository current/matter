import type { EnvironmentId, MatterChatArtifact } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  AppWindowIcon,
  CodeXmlIcon,
  FileTextIcon,
  FolderOpenIcon,
  LayoutDashboardIcon,
} from "lucide-react";
import {
  createContext,
  lazy,
  Suspense,
  use,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { MatterApiConfig } from "../../addons/matterApi";
import { useStableCallback } from "../../hooks/useStableCallback";
import { registerChatArtifactCommand } from "./chatArtifactCommand";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import {
  usePanelAnimationSettings,
  usePanelOpenAfterPaint,
  usePanelPresence,
} from "../../panelAnimations";
import { useMatterBotsQuery } from "../bots/matter/matterBotsApi";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle } from "../ui/toggle";
import { ChatArtifactShare } from "./ChatArtifactShare";
import {
  chatArtifactCardsByRun,
  readArtifactExcerpt,
  type ChatArtifactTurnItemRow,
} from "./chatArtifactTurns";
import { chatArtifactsApi, type ChatArtifactsApi } from "./chatArtifactsApi";

const Studio = lazy(() => import("./ChatArtifactStudio"));

export interface ArtifactWorkspace {
  api: ChatArtifactsApi;
  environmentId: EnvironmentId | null;
  domain: string | null;
  canShare: boolean;
}

export interface ChatArtifactTurnContextValue {
  cardsByRun: ReadonlyMap<string, ReadonlyArray<MatterChatArtifact>>;
  workspace: ArtifactWorkspace;
  open: (id: string) => Promise<void>;
}

export const ChatArtifactTurnContext = createContext<ChatArtifactTurnContextValue | null>(null);

const KIND_ICONS = {
  doc: FileTextIcon,
  html: CodeXmlIcon,
  react: AppWindowIcon,
  ui: LayoutDashboardIcon,
};

function Card({
  workspace,
  item,
  open,
}: {
  workspace: ArtifactWorkspace;
  item: MatterChatArtifact;
  open: () => void;
}) {
  const gt = useGT();
  const detail = useMatterBotsQuery(JSON.stringify([item.id, item.version]), async (signal) => {
    const { content } = await workspace.api.read(item.id, signal, item.version);
    return { content, excerpt: await readArtifactExcerpt(content, item) };
  });
  const excerpt = detail.data?.excerpt ?? "";
  const Icon = KIND_ICONS[item.kind];
  return (
    <div className="flex min-w-0 max-w-xl items-center gap-1 rounded-xl border bg-card pe-2 text-card-foreground shadow-xs">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-3 text-start hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={open}
      >
        <span
          className={cn(
            "grid size-10 shrink-0 place-items-center rounded-lg bg-current/10",
            item.kind === "doc" && "text-(--mk-accent)",
            item.kind === "html" && "text-(--mk-warning)",
            item.kind === "react" && "text-(--mk-success)",
            item.kind === "ui" && "text-info",
          )}
        >
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-sm font-medium">{item.title}</span>
          <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-2xs font-medium">
              {item.kind === "doc"
                ? gt`Markdown`
                : item.kind === "html"
                  ? gt`HTML`
                  : item.kind === "ui"
                    ? gt`Interactive UI`
                    : gt`React`}{" "}
              · {gt`v${{ version: item.version }}`}
            </span>
            {excerpt ? <span className="truncate">{excerpt}</span> : null}
          </span>
        </span>
        <span className="text-xs font-medium text-(--mk-accent)">{gt`Open`}</span>
      </button>
      <ChatArtifactShare {...workspace} item={item} content={detail.data?.content} compact />
    </div>
  );
}

export function ChatArtifactTurnCards({ runId }: { runId: string | null | undefined }) {
  const ctx = use(ChatArtifactTurnContext);
  const cards = runId ? ctx?.cardsByRun.get(runId) : undefined;
  if (!ctx || !cards?.length) return null;
  return (
    <div className="my-3 flex max-w-xl flex-col gap-2">
      {cards.map((item) => (
        <Card
          key={JSON.stringify([item.id, item.version])}
          workspace={ctx.workspace}
          item={item}
          open={() => void ctx.open(item.id)}
        />
      ))}
    </div>
  );
}

interface Options {
  environmentId: EnvironmentId | null;
  threadKey: string | null;
  config: MatterApiConfig | null;
  threadId: string | null;
  domain: string | null;
  canShare: boolean;
  revision: string;
  visibleTurnItems: ReadonlyArray<ChatArtifactTurnItemRow>;
  panelOpen: boolean;
  closePanel: () => void;
}

export function useChatArtifacts({
  environmentId,
  threadKey,
  config,
  threadId,
  domain,
  canShare,
  revision,
  visibleTurnItems,
  panelOpen,
  closePanel,
}: Options) {
  const gt = useGT();
  const owner = useOwnerWindow();
  const canLeave = useRef<(() => Promise<boolean>) | null>(null);
  const [reload, setReload] = useState(0);
  const [list, setList] = useState<{
    config: MatterApiConfig;
    threadId: string;
    items: readonly MatterChatArtifact[];
    requestKey: string;
  } | null>(null);
  const [selection, setSelection] = useState<{
    config: MatterApiConfig;
    threadId: string;
    id: string | null;
  } | null>(null);
  const requestKey = JSON.stringify([revision, reload]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh host metadata after tool calls, completed turns and edits on another device
  useEffect(() => {
    if (!config || !threadId) return;
    const controller = new AbortController();
    const refresh = () => setReload((n) => n + 1);
    owner.addEventListener("focus", refresh);
    void chatArtifactsApi(config, threadId)
      .list(controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setList({ config, threadId, items, requestKey });
      })
      .catch(() => {
        /* Older hosts have no chat artifact route. */
      });
    return () => {
      controller.abort();
      owner.removeEventListener("focus", refresh);
    };
  }, [config, threadId, requestKey, owner]);
  const available = list?.config === config && list.threadId === threadId;
  const items = available ? list.items : [];
  const selected =
    selection?.config === config && selection.threadId === threadId ? selection : null;
  const paneOpen = selected !== null && !panelOpen;
  const expanded = usePanelOpenAfterPaint(paneOpen);
  const { active: animated, durationMs } = usePanelAnimationSettings();
  const { value: retainedSelection } = usePanelPresence(
    selected !== null,
    selected,
    animated,
    threadKey,
    durationMs,
  );
  const renderedSelection =
    retainedSelection?.config === config && retainedSelection.threadId === threadId
      ? retainedSelection
      : null;
  const open = async (id: string | null) => {
    if (!config || !threadId) return;
    if (selected && selected.id !== id && canLeave.current && !(await canLeave.current())) return;
    if (id === null) setReload((n) => n + 1);
    if (panelOpen) closePanel();
    setSelection({ config, threadId, id });
  };
  const openLibrary = useStableCallback(() => open(null));
  const close = (current: NonNullable<typeof selection>) => {
    setSelection((latest) => (latest === current ? null : latest));
  };
  const togglePane = useStableCallback(async () => {
    if (!paneOpen || !selected) {
      await open(null);
    } else if (!canLeave.current || (await canLeave.current())) {
      close(selected);
    }
  });
  const enabled = available || !!selected;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expose the same workspace command while its header is available
  useEffect(() => {
    if (enabled && threadKey) return registerChatArtifactCommand(threadKey, openLibrary);
  }, [enabled, threadKey, openLibrary]);
  if (!config || !threadId) return null;
  const workspace = {
    api: chatArtifactsApi(config, threadId),
    environmentId,
    domain,
    canShare,
  };
  const cardsByRun = chatArtifactCardsByRun(visibleTurnItems, threadId, items);
  const label = gt`Artifacts`;
  const headerLabel = items.length > 0 ? `${label} (${items.length})` : label;
  return {
    header: enabled ? (
      <SharedTooltipTrigger
        label={headerLabel}
        side="bottom"
        render={
          <Toggle
            className="shrink-0 [-webkit-app-region:no-drag]"
            size="sm"
            variant="ghost"
            pressed={paneOpen}
            aria-busy={available && list.requestKey !== requestKey}
            aria-label={headerLabel}
            onPressedChange={togglePane}
          >
            <FolderOpenIcon className="size-4" aria-hidden="true" />
            {panelOpen ? null : <span className="@max-[900px]/workspace:hidden">{label}</span>}
            {items.length > 0 ? (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-2xs leading-none font-medium tabular-nums text-foreground">
                {items.length}
              </span>
            ) : null}
          </Toggle>
        }
      />
    ) : null,
    turnContext:
      cardsByRun.size > 0
        ? {
            cardsByRun,
            workspace,
            open: (id: string) => open(id),
          }
        : null,
    pane: renderedSelection ? (
      <div
        inert={!paneOpen}
        className={cn(
          "[--artifact-gap:var(--matter-shell-gap,0.5rem)] [--artifact-ease:var(--matter-sidebar-ease,cubic-bezier(0.32,0.72,0,1))] [--artifact-width:min(46cqw,var(--container-3xl))]",
          "absolute inset-(--artifact-gap) z-30 mt-(--workspace-topbar-height) flex min-h-0 min-w-0 shrink-0 justify-end overflow-clip @min-[800px]/workspace:static @min-[800px]/workspace:z-auto",
          expanded
            ? "@min-[800px]/workspace:ms-(--artifact-gap) @min-[800px]/workspace:w-(--artifact-width)"
            : "pointer-events-none @min-[800px]/workspace:w-0",
          animated &&
            "motion-safe:@min-[800px]/workspace:transition-[width,margin-inline-start] motion-safe:duration-(--artifact-duration) motion-safe:ease-(--artifact-ease)",
        )}
        style={{ "--artifact-duration": `${durationMs}ms` } as CSSProperties}
      >
        <aside
          aria-label={label}
          className={cn(
            "flex h-full w-full min-w-0 shrink-0 flex-col overflow-hidden rounded-(--artifact-radius) border bg-background [--artifact-radius:var(--matter-shell-radius,var(--radius-xl))] @min-[800px]/workspace:w-(--artifact-width)",
            !expanded && "@max-[800px]/workspace:translate-x-full",
            animated &&
              "motion-safe:@max-[800px]/workspace:transition-[translate] motion-safe:duration-(--artifact-duration) motion-safe:ease-(--artifact-ease)",
          )}
        >
          <Suspense fallback={null}>
            <Studio
              key={JSON.stringify([threadId, renderedSelection.id])}
              canLeave={canLeave}
              workspace={workspace}
              items={items}
              id={renderedSelection.id}
              open={open}
              close={() => close(renderedSelection)}
              refresh={() => setReload((n) => n + 1)}
            />
          </Suspense>
        </aside>
      </div>
    ) : null,
  };
}
