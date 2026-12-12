/* oxlint-disable shadcn/no-unknown-classes -- mk-row comes from matter/kit.css. */
import type { ThreadRunSummary } from "@t3tools/client-runtime/state/models";
import type { MatterBotArtifact } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  AppWindowIcon,
  ChevronRightIcon,
  CodeXmlIcon,
  FileTextIcon,
  LibraryBigIcon,
  LockKeyholeIcon,
  Maximize2Icon,
  Minimize2Icon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { useFormattingLocale } from "../../../i18n/I18nProvider";
import { cn } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../ui/empty";
import { Input } from "../../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import { Spinner } from "../../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { MatterBotArtifactEditor, type ArtifactSelection } from "./MatterBotArtifactEditor";
import {
  artifactErrorCode,
  matterBotArtifactsApi,
  type ArtifactDraft,
} from "./matterBotArtifactsApi";
import { isMatterBotRouteMissing, useMatterBotsQuery } from "./matterBotsApi";

interface PanelControl {
  open: boolean;
  onOpenChange: (open: boolean) => void;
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
        <span className="@max-[64rem]/bot-toolbar:hidden">
          <T>Artifacts</T>
        </span>
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        <T>Artifacts</T>
      </TooltipPopup>
    </Tooltip>
  );
}

const icons = { doc: FileTextIcon, html: CodeXmlIcon, react: AppWindowIcon };

function ArtifactRow({
  item,
  onOpen,
  latest = false,
}: {
  item: MatterBotArtifact;
  onOpen: () => void;
  latest?: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const Icon = icons[item.kind];
  const kind =
    item.kind === "doc" ? gt`Document` : item.kind === "html" ? gt`HTML page` : gt`React app`;
  return (
    <button
      type="button"
      className="mk-row flex w-full min-w-0 items-center gap-2 text-start"
      onClick={onOpen}
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-(--mk-fill) text-(--mk-accent)">
        <Icon aria-hidden className="size-4.5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col py-2.5">
        <span className="truncate font-medium">{item.title}</span>
        <span className="truncate text-xs text-muted-foreground">
          {latest ? gt`Latest artifact` : kind} · {gt`Version ${{ version: item.version }}`}
        </span>
      </span>
      {!latest ? (
        <time className="shrink-0 text-xs text-muted-foreground" dateTime={item.updatedAt}>
          {new Date(item.updatedAt).toLocaleDateString(locale, { month: "short", day: "numeric" })}
        </time>
      ) : null}
      <ChevronRightIcon aria-hidden className="size-3.5" />
    </button>
  );
}

function ArtifactLibrary({
  items,
  onSelect,
}: {
  items: readonly MatterBotArtifact[];
  onSelect: (selection: ArtifactSelection) => void;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState("");
  const matches = items.filter((item) =>
    item.title.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()),
  );
  return (
    <>
      {items.length === 0 ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LibraryBigIcon />
            </EmptyMedia>
            <EmptyTitle>
              <T>No artifacts yet</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Documents and apps you create with this bot will appear here.</T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          {items.length > 5 || filter ? (
            <div className="px-4 pt-3">
              <Input
                type="search"
                size="sm"
                aria-label={gt`Search artifacts`}
                placeholder={gt`Search artifacts`}
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
            </div>
          ) : null}
          <ul className="min-h-0 flex-1 overflow-y-auto p-2">
            {matches.map((item) => (
              <li key={item.id}>
                <ArtifactRow
                  item={item}
                  onOpen={() => onSelect({ id: item.id, updatedAt: item.updatedAt })}
                />
              </li>
            ))}
            {matches.length === 0 ? (
              <li className="p-4 text-center text-sm text-muted-foreground">
                <T>No matching artifacts</T>
              </li>
            ) : null}
          </ul>
        </>
      )}
      <div className="mt-auto flex items-center gap-1.5 border-t px-4 py-3 text-xs text-muted-foreground">
        <LockKeyholeIcon className="size-3.5" aria-hidden />
        <T>Private to this bot</T>
      </div>
    </>
  );
}

export function MatterBotArtifacts({
  config,
  botId,
  canEdit,
  latestRun,
  open,
  onOpenChange,
  children,
}: PanelControl & {
  config: MatterApiConfig;
  botId: string;
  canEdit: boolean;
  latestRun: Pick<ThreadRunSummary, "startedAt" | "completedAt"> | null | undefined;
  children: ReactNode;
}) {
  const gt = useGT();
  const [selection, setSelection] = useState<ArtifactSelection | null>(null);
  const [draft, setDraft] = useState<ArtifactDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const refresh = () => setRevision((value) => value + 1);
  const completedAt = latestRun?.completedAt;
  const list = useMatterBotsQuery(
    open || completedAt ? JSON.stringify([botId, open, completedAt, revision]) : null,
    (signal) => matterBotArtifactsApi.list(config, botId, signal),
  );
  const items = list.data?.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const latest = items?.[0];
  const showLatest =
    !open &&
    !draft &&
    !busy &&
    !list.error &&
    !list.loading &&
    latest &&
    completedAt &&
    latestRun.startedAt &&
    dismissed !== latest.updatedAt &&
    Date.parse(latest.updatedAt) >= Date.parse(latestRun.startedAt) &&
    Date.parse(latest.updatedAt) <= Date.parse(completedAt);
  const expandLabel = expanded ? gt`Show chat` : gt`Expand artifacts`;
  const disabled = artifactErrorCode(list.error) === "disabled";
  const unsupported =
    isMatterBotRouteMissing(list.error) || list.error instanceof SyntaxError || !list.error;
  const controls = (
    <>
      <div className="@max-[52rem]/artifacts:hidden">
        <Button
          variant="ghost-muted"
          size="icon-sm"
          aria-label={expandLabel}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
      </div>
      <Button
        variant="ghost-muted"
        size="icon-sm"
        aria-label={gt`Close artifacts`}
        onClick={() => onOpenChange(false)}
      >
        <XIcon />
      </Button>
    </>
  );
  return (
    <div className="@container/artifacts flex min-h-0 min-w-0 flex-1">
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          open && (expanded ? "hidden" : "@max-[52rem]/artifacts:hidden"),
        )}
      >
        {showLatest ? (
          <div className="mx-auto w-full max-w-xl shrink-0 px-4 pt-3">
            <div className="flex items-center gap-1 rounded-xl border p-1 pe-2">
              <ArtifactRow
                item={latest}
                latest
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
        {children}
      </div>
      {open || selection ? (
        <aside
          aria-label={gt`Artifacts`}
          className={cn(
            "flex min-h-0 min-w-0 flex-col overflow-auto border-s bg-background",
            expanded ? "flex-1" : "w-full @[52rem]/artifacts:w-[44%] @[52rem]/artifacts:max-w-2xl",
            !open && "hidden",
          )}
        >
          {!selection ? (
            <div className="flex shrink-0 items-center gap-1 border-b px-3 py-2">
              <LibraryBigIcon className="mx-1 size-4 text-muted-foreground" aria-hidden />
              <span className="flex-1 text-sm font-medium">
                <T>Artifacts</T>
              </span>
              {canEdit && items && !list.error ? (
                <Menu>
                  <MenuTrigger
                    render={<Button variant="outline" size="sm" aria-label={gt`New artifact`} />}
                  >
                    <PlusIcon />
                    <T>New</T>
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <MenuItem onClick={() => setSelection({ kind: "doc" })}>
                      <FileTextIcon />
                      <T>Document</T>
                    </MenuItem>
                    <MenuItem onClick={() => setSelection({ kind: "html" })}>
                      <CodeXmlIcon />
                      <T>HTML page</T>
                    </MenuItem>
                    <MenuItem onClick={() => setSelection({ kind: "react" })}>
                      <AppWindowIcon />
                      <T>React app</T>
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              ) : null}
              {controls}
            </div>
          ) : null}
          {selection ? (
            <MatterBotArtifactEditor
              key={JSON.stringify(selection)}
              config={config}
              botId={botId}
              items={items}
              busy={busy}
              setBusy={setBusy}
              draft={draft}
              setDraft={setDraft}
              canEdit={canEdit}
              selection={selection}
              visible={open}
              onBack={() => {
                setSelection(null);
                setBusy(false);
                setDraft(null);
                refresh();
              }}
              controls={controls}
              onSaved={refresh}
            />
          ) : list.loading && !items ? (
            <div className="grid flex-1 place-items-center">
              <Spinner />
            </div>
          ) : !items || list.error ? (
            <Empty size="compact">
              <EmptyHeader>
                <EmptyTitle>
                  {unsupported ? gt`Artifacts unavailable` : gt`Couldn’t load artifacts`}
                </EmptyTitle>
                {unsupported ? (
                  <EmptyDescription>
                    {disabled
                      ? gt`Turn this bot back on to use artifacts.`
                      : gt`Update Matter on the bot’s computer to use artifacts.`}
                  </EmptyDescription>
                ) : null}
              </EmptyHeader>
              <Button size="sm" variant="outline" onClick={refresh}>
                <T>Retry</T>
              </Button>
            </Empty>
          ) : (
            <ArtifactLibrary
              items={items}
              onSelect={(item) => {
                if ("updatedAt" in item) setDismissed(item.updatedAt);
                setSelection(item);
              }}
            />
          )}
        </aside>
      ) : null}
    </div>
  );
}
