import type { MatterBotArtifact, MatterBotArtifactDetail } from "@t3tools/contracts";
import { useBlocker } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ChevronLeftIcon,
  CalendarClockIcon,
  CopyPlusIcon,
  DownloadIcon,
  EllipsisIcon,
  HistoryIcon,
  Trash2Icon,
} from "lucide-react";
import { lazy, Suspense, use, useRef, useState, type ReactNode } from "react";
import { ArtifactOwnerContext, MatterArtifactRoutine } from "./MatterArtifactRoutine";
import { MatterArtifactComparison } from "./MatterArtifactComparison";
import { MatterArtifactFeedback } from "./MatterArtifactFeedback";
import { MatterArtifactOutline, useArtifactOutline } from "./MatterArtifactOutline";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { useClientSettings } from "../../../hooks/useSettings";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { observeResize } from "../../../lib/observeResize";
import { cn } from "../../../lib/utils";
import { formatDateTimeTimestamp } from "../../../timestampFormat";
import ChatMarkdown from "../../ChatMarkdown";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import type { ArtifactEdit } from "./matterArtifactDraft";
import { MatterArtifactPreview } from "./MatterArtifactPreview";
import { artifactFile, MatterBotArtifactShare } from "./MatterBotArtifactShare";
import { MatterBotArtifactSource } from "./MatterBotArtifactSource";
import { MatterBotArtifactTrash } from "./MatterBotArtifactTrash";
import {
  artifactErrorCode,
  matterBotArtifactsApi,
  type ArtifactDraft,
} from "./matterBotArtifactsApi";
import { isMatterBotConflict, matterBotErrorMessage, useMatterBotsQuery } from "./matterBotsApi";

type Kind = MatterBotArtifact["kind"];
export type ArtifactSelection =
  | { id: string; updatedAt: string; version?: number }
  | { kind: Kind };
interface EditorProps {
  config: MatterApiConfig;
  botId: string;
  canEdit: boolean;
  canTrash?: boolean | undefined;
  canRemove?: boolean;
  selection: ArtifactSelection;
  visible: boolean;
  items: readonly MatterBotArtifact[] | undefined;
  draft: ArtifactEdit | null;
  canResume: boolean;
  setDraft: (draft: ArtifactEdit | null) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  controls: ReactNode;
  fromFiles?: boolean;
  onBack: () => void;
  onSaved: () => void;
}

const DOCUMENT_MARKDOWN = { inert: true };
const MatterBotArtifactTable = lazy(() => import("./MatterBotArtifactTable"));
type ArtifactView = "preview" | "source" | "table";
const MIN_PANE_WIDTH = 424;

function confirmLoss(message: string, confirmLabel: string) {
  return (
    requestConfirmDialog(message, { variant: "destructive", confirmLabel }) ??
    window.confirm(message)
  );
}

export function MatterBotArtifactEditor({
  config,
  botId,
  canEdit,
  canTrash: libraryCanTrash,
  canRemove = true,
  selection,
  visible,
  items,
  draft,
  canResume,
  setDraft,
  busy,
  setBusy,
  controls,
  fromFiles = false,
  onBack,
  onSaved,
}: EditorProps) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [id, setId] = useState("id" in selection ? selection.id : null);
  const [reload, setReload] = useState(0);
  const [saved, setSaved] = useState<MatterBotArtifactDetail | null>(null);
  // A parked draft can offer Resume editing without reading the artifact in the background.
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);
  const read = useMatterBotsQuery(
    id && !saved && opened ? JSON.stringify([id, reload]) : null,
    (signal) => matterBotArtifactsApi.detail(config, botId, id!, signal),
  );
  const current = saved ?? (read.loading || read.error ? null : (read.data?.artifact ?? null));
  const canTrash = libraryCanTrash === true || read.data?.canTrash === true;
  const [version, setVersion] = useState<number | null>(
    "id" in selection ? (selection.version ?? null) : null,
  );
  const historical = version !== null && current !== null && version !== current.version;
  const past = useMatterBotsQuery(
    historical ? JSON.stringify([current.id, version, reload]) : null,
    (signal) => matterBotArtifactsApi.read(config, botId, id!, signal, version!),
  );
  const shown = historical ? (past.loading || past.error ? null : past.data) : current;
  const title = draft?.title ?? shown?.title ?? "";
  const content = draft?.content ?? shown?.content ?? "";
  const kind = draft?.kind ?? current?.kind ?? ("kind" in selection ? selection.kind : "doc");
  const dirty = draft !== null;
  const edit = (value: ArtifactDraft) => {
    if (
      (!id || current) &&
      value.title === (current?.title ?? "") &&
      value.content === (current?.content ?? "")
    ) {
      setDraft(null);
      return;
    }
    const base = current
      ? { id: current.id, updatedAt: current.updatedAt, version: current.version }
      : null;
    setDraft({ ...(draft ?? { kind, base }), ...value });
  };
  // In a split, the last focused pane becomes the active tab when the editor narrows.
  const [mode, setMode] = useState<ArtifactView>(id && !draft ? "preview" : "source");
  const [wide, setWide] = useState(false);
  const [preferSplit, setPreferSplit] = useState(true);
  const canSplit = wide && kind !== "doc";
  const split = canSplit && preferSplit;
  const showSource = split || mode !== "preview";
  const showPreview = split || mode === "preview";
  const [tableIndex, setTableIndex] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const newer =
    current && items?.find((item) => item.id === current.id && item.version > current.version);
  const conflict =
    isMatterBotConflict(error) ||
    !!newer ||
    draft?.issue === "conflict" ||
    !!(draft?.base && current && draft.base.version !== current.version);
  const missing =
    draft?.issue === "not_found" ||
    artifactErrorCode(error) === "not_found" ||
    (dirty && !current && artifactErrorCode(read.error) === "not_found");
  const limit = artifactErrorCode(error) === "limit";
  const maxBytes = 256 * 1024;
  const tooLong =
    content.length * 3 > maxBytes && new TextEncoder().encode(content).length > maxBytes;
  const editable = canEdit && !historical && !busy;
  const canWrite = canEdit && !busy && !tooLong && title.trim() !== "";
  const canSave = canWrite && (dirty || historical || !current);
  const canCopy = dirty || historical;
  const canCommit = canSave && !missing && !conflict && (!id || !!current);
  const discard = async () =>
    !dirty || (await confirmLoss(gt`Discard your unsaved changes?`, gt`Discard`));
  useBlocker({
    disabled: !dirty && !busy,
    shouldBlockFn: async () => busy || (!canResume && !(await discard())),
    enableBeforeUnload: dirty || busy,
  });

  const reloadLatest = async () => {
    if (busy || !(await discard())) return;
    setDraft(null);
    setSaved(null);
    setVersion(null);
    setError(null);
    setReload((n) => n + 1);
  };
  const save = async (action: "save" | "duplicate" | "recover" = "save") => {
    if (!canWrite || (action === "save" && !canCommit)) return;
    setBusy(true);
    setError(null);
    const name = title.trim();
    const input = {
      title: action === "duplicate" ? gt`Copy of ${{ title: name }}`.slice(0, 160).trim() : name,
      content,
    };
    try {
      const artifact =
        current && action === "save"
          ? await matterBotArtifactsApi.update(config, botId, current, input)
          : await matterBotArtifactsApi.create(config, botId, { ...input, kind });
      setId(artifact.id);
      setSaved(artifact);
      setVersion(null);
      setDraft(null);
      if (!split) setMode((view) => (view === "table" ? view : "preview"));
      onSaved();
    } catch (cause) {
      if (action === "save" && draft?.base) {
        if (isMatterBotConflict(cause)) setDraft({ ...draft, issue: "conflict" });
        else if (artifactErrorCode(cause) === "not_found")
          setDraft({ ...draft, issue: "not_found" });
      }
      setError(cause);
    }
    setBusy(false);
  };
  const editorTitle = useRef<HTMLHeadingElement>(null);
  const canRemoveCurrent =
    canRemove && canEdit && !historical && current?.id === id && current?.botId === botId;
  const removable = canRemoveCurrent && !dirty && !conflict && !missing;
  const stillRemovable = useStableCallback(
    (trash: boolean) => editorTitle.current !== null && removable && trash === canTrash,
  );
  const remove = async () => {
    if (!current || busy || !removable) return;
    setBusy(true);
    const confirmed = canTrash
      ? await confirmLoss(
          gt`Move “${{ title: current.title }}” to Trash? Shared links will be revoked. You can restore all versions from Trash.`,
          gt`Move to Trash`,
        )
      : await confirmLoss(
          gt`Permanently delete “${{ title: current.title }}” and all its versions? This host has no Trash. This can’t be undone.`,
          gt`Delete`,
        );
    if (confirmed && stillRemovable(canTrash)) {
      try {
        if (canTrash) await matterBotArtifactsApi.trash(config, botId, current);
        else await matterBotArtifactsApi.remove(config, botId, current);
        onBack();
        return;
      } catch (cause) {
        setError(cause);
      }
    }
    setBusy(false);
  };
  const loading = historical ? past.loading : read.loading;
  const versions =
    current && current.version > 1
      ? Array.from({ length: current.version }, (_, index) => {
          const number = current.version - index;
          return {
            value: number,
            label:
              number === current.version && !conflict
                ? gt`Version ${{ version: number }} · Current`
                : gt`Version ${{ version: number }}`,
          };
        })
      : [];
  const newTitle =
    kind === "doc" ? gt`New document` : kind === "html" ? gt`New HTML page` : gt`New React app`;
  const sourceLabel = kind === "doc" ? gt`Markdown` : gt`Source`;
  const heading = title.trim() || (id ? gt`Artifact` : newTitle);
  const owner = use(ArtifactOwnerContext);
  const [scheduling, setScheduling] = useState(false);
  const preview = visible && mode === "preview" && kind === "doc" && !loading ? content : null;
  const { article, headings } = useArtifactOutline(preview);
  if (!visible) return null;
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      ref={(node) => {
        if (!node || kind === "doc") return;
        const measure = () => setWide(node.clientWidth >= 2 * MIN_PANE_WIDTH);
        measure();
        return observeResize(node, measure);
      }}
      onKeyDown={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key === "s" &&
          event.currentTarget.contains(event.target as Node)
        ) {
          event.preventDefault();
          if (!historical && !event.repeat) void save();
        }
      }}
    >
      {scheduling && owner?.projectId && current && canEdit ? (
        <MatterArtifactRoutine
          artifact={current}
          threadRef={owner.threadRef}
          projectId={owner.projectId}
          onClose={() => setScheduling(false)}
        />
      ) : null}
      <div className="flex shrink-0 items-center gap-1 border-b px-3 py-2">
        <Button
          variant="ghost"
          size={fromFiles ? "sm" : "icon-sm"}
          aria-label={fromFiles ? gt`Back to Files` : gt`Back to artifacts`}
          disabled={busy}
          onClick={async () => {
            if (await discard()) onBack();
          }}
        >
          <ChevronLeftIcon />
          {fromFiles && gt`Files`}
        </Button>
        <h2 ref={editorTitle} className="min-w-0 flex-1 truncate text-sm font-medium">
          {heading}
        </h2>
        {dirty ? (
          <span className="text-xs text-muted-foreground" role="status">
            <T>Edited</T>
          </span>
        ) : null}
        {owner && current && canEdit && !historical && !missing && !busy && !dirty && !conflict ? (
          <MatterArtifactFeedback
            threadRef={owner.threadRef}
            artifact={current}
            onReturnToChat={owner.returnToChat}
          />
        ) : null}
        {current && shown && canEdit && !missing ? (
          <MatterBotArtifactShare
            key={JSON.stringify([botId, current.id, shown.version])}
            config={config}
            botId={botId}
            current={current}
            revision={shown}
            hasDraft={dirty}
            source={{ kind, title, content }}
            disabled={busy}
            onConflict={setError}
            blocked={
              conflict
                ? gt`Load the latest version to share a link.`
                : historical
                  ? gt`Restore this version to share it by link.`
                  : dirty
                    ? gt`Save your edits to share them by link.`
                    : null
            }
          />
        ) : null}
        {shown || draft ? (
          <Menu>
            <MenuTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label={gt`Artifact actions`} />}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {owner?.projectId && current && canEdit && !historical ? (
                <MenuItem
                  disabled={busy || dirty || conflict || missing}
                  onClick={() => setScheduling(true)}
                >
                  <CalendarClockIcon />
                  <T>Schedule updates…</T>
                </MenuItem>
              ) : null}
              {current && canEdit ? (
                <MenuItem disabled={!canWrite} onClick={() => void save("duplicate")}>
                  <CopyPlusIcon />
                  <T>Duplicate</T>
                </MenuItem>
              ) : null}
              <MenuItem
                onClick={() => {
                  const file = artifactFile({ kind, title, content });
                  downloadBlob(file, file.name);
                }}
              >
                <DownloadIcon />
                <T>Export</T>
              </MenuItem>
              {canRemoveCurrent ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    variant="destructive"
                    disabled={busy || !removable}
                    onClick={() => void remove()}
                  >
                    <Trash2Icon />
                    {canTrash ? gt`Move to Trash…` : gt`Delete artifact…`}
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>
        ) : null}
        {controls}
      </div>
      {current || !id || (missing && dirty) ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-2">
          <MatterSegmented<ArtifactView | "split">
            label={gt`Artifact view`}
            value={split ? "split" : mode}
            options={[
              { value: "preview", label: gt`Preview` },
              { value: "source", label: sourceLabel },
              ...(canSplit ? [{ value: "split" as const, label: gt`Side by side` }] : []),
              ...(kind === "doc" ? [{ value: "table" as const, label: gt`Table` }] : []),
            ]}
            onChange={(view) => {
              if (canSplit) setPreferSplit(view === "split");
              if (view !== "split") setMode(view);
            }}
          />
          <div className="ms-auto flex items-center gap-1.5">
            {headings ? <MatterArtifactOutline article={article} headings={headings} /> : null}
            {current && versions.length > 0 && !dirty ? (
              <Select
                items={versions}
                disabled={busy}
                value={version ?? current.version}
                onValueChange={(value) => {
                  setVersion(value === current.version ? null : value);
                  setDraft(null);
                  setError(null);
                }}
              >
                <SelectTrigger variant="ghost" size="xs" aria-label={gt`Version history`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup align="end">
                  {versions.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : current && !dirty ? (
              <span className="text-xs text-muted-foreground">
                {conflict
                  ? gt`Version ${{ version: current.version }}`
                  : gt`Version ${{ version: current.version }} · Current`}
              </span>
            ) : null}
            {canEdit && !historical && (dirty || !current) ? (
              <Button size="xs" disabled={!canCommit} onClick={() => void save()}>
                <T>Save</T>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {error || tooLong || conflict || missing ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-4 py-3 text-xs wrap-anywhere"
        >
          {tooLong
            ? gt`The maximum artifact size is 256 KB.`
            : missing
              ? gt`This artifact was deleted.`
              : conflict
                ? gt`A newer version is available.`
                : limit
                  ? gt`This bot has reached an artifact storage limit. Export your work before leaving.`
                  : matterBotErrorMessage(error)}
          {limit && canEdit && canRemove && canTrash && !busy ? (
            <MatterBotArtifactTrash config={config} botId={botId} onChanged={onSaved} />
          ) : null}
          {conflict && !missing ? (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void reloadLatest()}>
              <T>Load latest</T>
            </Button>
          ) : null}
          {(conflict || missing) && canCopy && canEdit ? (
            <Button size="xs" disabled={!canSave} onClick={() => void save("recover")}>
              <T>Save a copy</T>
            </Button>
          ) : null}
        </div>
      ) : null}
      {loading ? (
        <div className="grid flex-1 place-items-center">
          <Spinner />
        </div>
      ) : !shown && (id || historical) && !(missing && dirty) ? (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground"
          role="alert"
        >
          <T>Couldn’t load this version.</T>
          {draft ? (
            <Button size="sm" variant="outline" onClick={() => setReload((n) => n + 1)}>
              <T>Retry</T>
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => void reloadLatest()}>
              <T>Load latest</T>
            </Button>
          )}
        </div>
      ) : (
        <>
          {historical && shown ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2 text-xs">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <HistoryIcon className="size-3.5" aria-hidden />
                <time dateTime={shown.updatedAt}>
                  {formatDateTimeTimestamp(shown.updatedAt, timestampFormat)}
                </time>
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {current ? <MatterArtifactComparison before={shown} after={current} /> : null}
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void reloadLatest()}
                >
                  <T>Back to current</T>
                </Button>
                {canEdit ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canCommit}
                    onClick={() => void save()}
                  >
                    <T>Restore as new version</T>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
          <div className="flex min-h-0 min-w-0 flex-1">
            {/* Keep the app textarea mounted so tab and width changes preserve selection and undo. */}
            {showSource || kind !== "doc" ? (
              <div
                className={cn("min-h-0 min-w-0 flex-1 flex-col", showSource ? "flex" : "hidden")}
                onFocusCapture={() => {
                  if (split) setMode("source");
                }}
              >
                {!historical && canEdit ? (
                  <div className="px-4 pt-3">
                    <Input
                      size="sm"
                      autoFocus={!current}
                      aria-label={gt`Artifact title`}
                      placeholder={gt`Title`}
                      maxLength={160}
                      value={title}
                      readOnly={busy}
                      onChange={(event) => edit({ title: event.target.value, content })}
                    />
                  </div>
                ) : null}
                {mode === "table" && kind === "doc" ? (
                  <Suspense fallback={<Spinner />}>
                    <MatterBotArtifactTable
                      title={title}
                      content={content}
                      readOnly={!editable}
                      selected={tableIndex}
                      onSelect={setTableIndex}
                      onChange={(value) => edit({ title, content: value })}
                    />
                  </Suspense>
                ) : (
                  <MatterBotArtifactSource
                    kind={kind}
                    label={sourceLabel}
                    readOnly={!editable}
                    content={content}
                    onChange={(value) => edit({ title, content: value })}
                  />
                )}
              </div>
            ) : null}
            {showPreview ? (
              <div
                className={cn("flex min-h-0 min-w-0 flex-1 flex-col", split && "border-s")}
                onFocusCapture={() => {
                  if (split) setMode("preview");
                }}
              >
                {!content.trim() ? (
                  <div className="grid flex-1 place-items-center text-sm text-muted-foreground">
                    <T>Nothing to preview</T>
                  </div>
                ) : kind === "doc" ? (
                  <article
                    ref={article}
                    data-matter-artifact-content=""
                    className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto px-6 py-5 select-text"
                  >
                    <ChatMarkdown
                      text={content}
                      cwd={undefined}
                      parseRawHtml={false}
                      extensions={DOCUMENT_MARKDOWN}
                      className="mx-auto max-w-prose"
                    />
                  </article>
                ) : (
                  <MatterArtifactPreview
                    key={JSON.stringify([id, shown?.version])}
                    kind={kind}
                    content={content}
                  />
                )}
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
