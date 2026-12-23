import type { ThreadRunSummary } from "@t3tools/client-runtime/state/models";
import { useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  LibraryBigIcon,
  Maximize2Icon,
  MessageSquareIcon,
  Minimize2Icon,
  PencilLineIcon,
  XIcon,
} from "lucide-react";
import {
  createContext,
  lazy,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "../../../hooks/useResizableWidth";
import { observeResize } from "../../../lib/observeResize";
import { cn } from "../../../lib/utils";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { useEnvironmentSessionId } from "../../../state/session";
import { RightPanelResizeHandle } from "../../preview/RightPanelResizeHandle";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { Spinner } from "../../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { ArtifactChatContext, artifactCardsByRun } from "./MatterArtifactTurnCards";
import type { ArtifactSelection } from "./MatterBotArtifactEditor";
import {
  type ArtifactChoice,
  ArtifactRow,
  MatterBotArtifactLibrary,
  NewArtifactMenu,
} from "./MatterBotArtifactLibrary";
import { useArtifactDraft } from "./matterArtifactDraft";
import { artifactErrorCode, matterBotArtifactsApi } from "./matterBotArtifactsApi";
import { isMatterBotRouteMissing, useMatterBotsQuery } from "./matterBotsApi";

const LazyMatterBotArtifactEditor = lazy(() =>
  import("./MatterBotArtifactEditor").then((m) => ({ default: m.MatterBotArtifactEditor })),
);
const LazyMatterBotArtifactTrash = lazy(() =>
  import("./MatterBotArtifactTrash").then((m) => ({ default: m.MatterBotArtifactTrash })),
);

interface PanelControl {
  open: boolean;
  onOpenChange: (open: boolean, origin?: "files") => void;
}

export function MatterBotArtifactsButton({ open, onOpenChange }: PanelControl) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="sm"
            variant={open ? "secondary" : "ghost"}
            aria-label={gt`Artifacts`}
            aria-expanded={open}
            onClick={() => onOpenChange(!open)}
          />
        }
      >
        <LibraryBigIcon />
        <span className="@max-[30rem]/bot-toolbar:hidden">
          <T>Artifacts</T>
        </span>
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        <T>Artifacts</T>
      </TooltipPopup>
    </Tooltip>
  );
}

/**
 * With `staged`, the bot page's stage draws the library and the chat's artifact strips, which it
 * reads here, in place of this component's own split pane.
 */
export const ArtifactStageContext = createContext<{
  pane: ReactNode;
  strips: ReactNode;
  /** An artifact is open in the editor, which must stay mounted while the stage shows something else. */
  held: boolean;
} | null>(null);

const MIN_ARTIFACT_WIDTH = 424;
const MIN_CHAT_WIDTH = 400;
const MIN_SPLIT_WIDTH = 880;

interface ArtifactsProps extends PanelControl {
  fromFiles?: boolean;
  onReturnToChat?: () => void;
  config: MatterApiConfig;
  botId: string;
  canEdit: boolean;
  unavailable?: boolean;
  paused?: boolean;
  latestRun: Pick<ThreadRunSummary, "startedAt" | "completedAt"> | null | undefined;
  staged?: boolean;
  /** Replaces the staged library's title, where the stage puts its Artifacts and Files switch. */
  stagedLead?: ReactNode;
  children: ReactNode;
}

export function MatterBotArtifacts(props: ArtifactsProps) {
  const primaryId = usePrimaryEnvironmentId();
  const selectedHost = useSearch({
    from: "/_chat/bots/matter/$botId",
    shouldThrow: false,
    select: (search) => search.environmentId,
  });
  const hostId = selectedHost ?? primaryId;
  const sessionId = useEnvironmentSessionId(hostId);
  const key = JSON.stringify([hostId, sessionId, props.botId]);
  return <ArtifactWorkspace key={key} {...props} scope={hostId && sessionId ? key : null} />;
}

function ArtifactWorkspace({
  scope,
  config,
  botId,
  canEdit,
  unavailable = false,
  paused = false,
  latestRun,
  fromFiles = false,
  onReturnToChat,
  open,
  onOpenChange,
  staged = false,
  stagedLead,
  children,
}: ArtifactsProps & { scope: string | null }) {
  const gt = useGT();
  const { draft, setDraft, canResume } = useArtifactDraft(scope);
  const [selection, setSelection] = useState<ArtifactSelection | null>(() => {
    if (!draft) return null;
    return draft.base
      ? { id: draft.base.id, updatedAt: draft.base.updatedAt }
      : { kind: draft.kind };
  });
  const [busy, setBusy] = useState(false);
  const editing = draft !== null || busy;
  const panel = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [rowWidth, setRowWidth] = useState(0);
  const wide = rowWidth >= MIN_SPLIT_WIDTH;
  const split = wide && !expanded;
  const maxWidth = Math.max(MIN_ARTIFACT_WIDTH, rowWidth - MIN_CHAT_WIDTH);
  const { width, handlers, setWidth } = useResizableWidth({
    storageKey: "mattr:bot-artifacts:width:v1",
    defaultWidth: Math.round(rowWidth * 0.55),
    minWidth: MIN_ARTIFACT_WIDTH,
    maxWidth,
    edge: "left",
  });
  const refresh = () => setRevision((value) => value + 1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep keyboard navigation and Escape inside the pane after its opener disappears
  useLayoutEffect(() => {
    const node = panel.current;
    if (open && node && !node.contains(node.ownerDocument.activeElement)) {
      node.focus({ preventScroll: true });
    }
  }, [open]);
  const completedAt = latestRun?.completedAt;
  const list = useMatterBotsQuery(
    !unavailable && (open || completedAt)
      ? JSON.stringify([botId, open, completedAt, revision])
      : null,
    (signal) => matterBotArtifactsApi.library(config, botId, signal),
  );
  const items = list.data?.artifacts.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const latest = items?.[0];
  const showLatest =
    !open &&
    !unavailable &&
    !editing &&
    !list.error &&
    !list.loading &&
    latest &&
    !latest.turns?.length &&
    completedAt &&
    latestRun.startedAt &&
    dismissed !== latest.updatedAt &&
    Date.parse(latest.updatedAt) >= Date.parse(latestRun.startedAt) &&
    Date.parse(latest.updatedAt) <= Date.parse(completedAt);
  const expandLabel = expanded ? gt`Show chat` : gt`Expand artifacts`;
  const disabled = artifactErrorCode(list.error) === "disabled";
  const unsupported =
    isMatterBotRouteMissing(list.error) || list.error instanceof SyntaxError || !list.error;
  const editable = canEdit && !unavailable && !list.error;
  const canManageLibrary = editable && !!items && !!scope && !selection && !editing;
  const create = (choice: ArtifactChoice) => {
    if (!canManageLibrary) return;
    if (typeof choice === "string") {
      setSelection({ kind: choice });
      return;
    }
    const { kind, title, content } = choice;
    setDraft({ kind, title, content, base: null });
    setSelection({ kind });
  };
  const controls = staged ? null : (
    <>
      {wide ? (
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={expandLabel}
          title={expandLabel}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
      ) : null}
      <Button
        variant="ghost-muted"
        size={wide ? "icon-sm" : "sm"}
        aria-label={wide ? gt`Close artifacts` : gt`Back to chat`}
        title={wide ? gt`Close artifacts` : gt`Back to chat`}
        onClick={() => {
          if (!wide && fromFiles && onReturnToChat) onReturnToChat();
          else onOpenChange(false);
        }}
      >
        {wide ? (
          <XIcon />
        ) : (
          <>
            <MessageSquareIcon />
            <T>Chat</T>
          </>
        )}
      </Button>
    </>
  );
  const strips = (
    <>
      {!open && !unavailable && draft ? (
        <div className="mx-auto flex w-full max-w-xl justify-center px-4 pt-3">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(true)}>
            <PencilLineIcon />
            <T>Resume editing</T>
            <span className="max-w-40 truncate">{draft.title}</span>
          </Button>
        </div>
      ) : null}
      {showLatest ? (
        <div className="mx-auto w-full max-w-xl shrink-0 px-4 pt-3">
          <div className="flex items-center gap-1 rounded-xl border p-1 pe-2">
            <ArtifactRow
              item={latest}
              onOpen={() => {
                setSelection({ id: latest.id, updatedAt: latest.updatedAt });
                setDismissed(latest.updatedAt);
                onOpenChange(true);
              }}
            />
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Dismiss artifact`}
              onClick={() => setDismissed(latest.updatedAt)}
            >
              <XIcon />
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
  const chat = (
    <ArtifactChatContext
      value={{
        cards: artifactCardsByRun(unavailable || list.error ? undefined : items),
        onOpen: (item, version, origin) => {
          if (!editing) {
            setSelection({
              id: item.id,
              updatedAt: item.updatedAt,
              ...(version < item.version ? { version } : {}),
            });
          }
          onOpenChange(true, origin);
        },
        editing,
      }}
    >
      {children}
    </ArtifactChatContext>
  );
  const pane = (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      {!selection ? (
        <div className="flex shrink-0 items-center gap-1 border-b px-3 py-2">
          {stagedLead ?? (
            <>
              <LibraryBigIcon className="mx-1 size-4 text-muted-foreground" aria-hidden />
              <span className="min-w-0 truncate text-sm font-medium">
                <T>Artifacts</T>
              </span>
            </>
          )}
          {items && items.length > 0 && !unavailable && !list.error ? (
            <span className="ms-1 text-xs tabular-nums text-muted-foreground">{items.length}</span>
          ) : null}
          <div className="flex-1" />
          {canManageLibrary && list.data?.canTrash ? (
            <Suspense fallback={null}>
              <LazyMatterBotArtifactTrash config={config} botId={botId} onChanged={refresh} />
            </Suspense>
          ) : null}
          {canManageLibrary ? <NewArtifactMenu onSelect={create} /> : null}
          {controls}
        </div>
      ) : null}
      {unavailable || (selection && list.error) ? (
        <div role="status" className="border-b bg-muted/40 px-4 py-2 text-xs">
          {unavailable
            ? gt`Disconnected. Reconnect to manage artifacts.`
            : gt`Couldn’t refresh artifacts.`}
          {!unavailable ? (
            <Button size="xs" variant="ghost" onClick={refresh}>
              <T>Retry</T>
            </Button>
          ) : null}
        </div>
      ) : paused && !selection ? (
        <div className="border-b px-4 py-2 text-xs text-muted-foreground">
          {canEdit
            ? gt`This bot is paused. You can still edit its artifacts.`
            : gt`This bot is paused.`}
        </div>
      ) : null}
      {selection ? (
        <Suspense
          fallback={
            <div className="grid flex-1 place-items-center" role="status">
              <Spinner />
            </div>
          }
        >
          <LazyMatterBotArtifactEditor
            key={JSON.stringify(selection)}
            config={config}
            botId={botId}
            items={items}
            busy={busy}
            setBusy={setBusy}
            draft={draft}
            canResume={canResume}
            setDraft={setDraft}
            canEdit={editable}
            canTrash={list.data?.canTrash}
            canRemove={!!scope && !!items}
            selection={selection}
            visible={open}
            fromFiles={fromFiles}
            onBack={() => {
              if (fromFiles) onOpenChange(false);
              setSelection(null);
              setBusy(false);
              setDraft(null);
              refresh();
            }}
            controls={controls}
            onSaved={refresh}
          />
        </Suspense>
      ) : null}
      {unavailable ? null : items && !list.error ? (
        <div className={cn("flex min-h-0 flex-1 flex-col", selection && "hidden")}>
          <MatterBotArtifactLibrary
            config={config}
            items={items}
            onCreate={canManageLibrary ? create : undefined}
            onSelect={(item) => {
              if ("updatedAt" in item) setDismissed(item.updatedAt);
              setSelection(item);
            }}
          />
        </div>
      ) : selection ? null : list.loading ? (
        <div className="grid flex-1 place-items-center">
          <Spinner />
        </div>
      ) : (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>
              {unsupported ? gt`Artifacts unavailable` : gt`Couldn’t load artifacts`}
            </EmptyTitle>
            {unsupported ? (
              <EmptyDescription>
                {disabled
                  ? gt`Turn on Matter Bots on this computer to use artifacts.`
                  : gt`Update Matter on the bot’s computer to use artifacts.`}
              </EmptyDescription>
            ) : null}
          </EmptyHeader>
          <Button size="sm" variant="outline" onClick={refresh}>
            <T>Retry</T>
          </Button>
        </Empty>
      )}
    </div>
  );
  if (staged) {
    return (
      <ArtifactStageContext value={{ pane, strips, held: selection !== null }}>
        {chat}
      </ArtifactStageContext>
    );
  }
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1"
      ref={(node) => {
        if (!node || !open) return;
        const measure = () => setRowWidth(node.clientWidth);
        measure();
        return observeResize(node, measure);
      }}
    >
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", open && !split && "hidden")}>
        {strips}
        {chat}
      </div>
      {open || selection ? (
        <aside
          ref={panel}
          tabIndex={-1}
          aria-label={gt`Artifacts`}
          className={cn(
            "relative flex min-h-0 min-w-0 shrink-0 flex-col bg-background outline-none",
            split ? "w-(--resizable-width) border-s" : "flex-1",
            !open && "hidden",
          )}
          style={
            split ? ({ [RESIZABLE_WIDTH_PROPERTY]: `${width}px` } as CSSProperties) : undefined
          }
          onKeyDown={(event) => {
            if (
              event.key === "Escape" &&
              !event.defaultPrevented &&
              !event.nativeEvent.isComposing &&
              event.currentTarget.contains(event.target as Node)
            ) {
              event.preventDefault();
              onOpenChange(false);
            }
          }}
        >
          {split && open ? (
            <RightPanelResizeHandle
              handlers={handlers}
              label={gt`Resize artifacts`}
              tabIndex={0}
              aria-valuenow={width}
              aria-valuemin={MIN_ARTIFACT_WIDTH}
              aria-valuemax={maxWidth}
              onKeyDown={(event) => {
                if (event.altKey || event.ctrlKey || event.metaKey) return;
                const next = {
                  ArrowLeft: width + 16,
                  ArrowRight: width - 16,
                  Home: MIN_ARTIFACT_WIDTH,
                  End: maxWidth,
                }[event.key];
                if (next === undefined) return;
                event.preventDefault();
                event.stopPropagation();
                setWidth(next);
              }}
            />
          ) : null}
          {pane}
        </aside>
      ) : null}
    </div>
  );
}
