import {
  exceedsMatterArtifactLimit,
  type MatterBotArtifact,
  type MatterBotArtifactDetail,
} from "@t3tools/contracts/matterBotArtifacts";
import { useBlocker } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ChevronLeftIcon,
  CalendarClockIcon,
  CopyPlusIcon,
  DownloadIcon,
  EllipsisIcon,
  HistoryIcon,
  LockKeyholeIcon,
  LockKeyholeOpenIcon,
  Trash2Icon,
} from "lucide-react";
import { lazy, Suspense, use, useRef, useState, type ReactNode } from "react";
import { ArtifactOwnerContext } from "./artifactOwnerContext";
import { MatterArtifactRoutine } from "./MatterArtifactRoutine";
import { MatterArtifactComparison } from "./MatterArtifactComparison";
import { useArtifactRecovery } from "./MatterArtifactConflict";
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
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import type { ArtifactEdit } from "./matterArtifactDraft";
import { MatterArtifactPreview } from "./MatterArtifactPreview";
import { artifactFile, MatterBotArtifactShare } from "./MatterBotArtifactShare";
import { MatterBotArtifactSource } from "./MatterBotArtifactSource";
import { MatterBotArtifactTrash } from "./MatterBotArtifactTrash";
import {
  artifactErrorCode,
  isArtifactDetail,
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
const JsonRenderArtifactView = lazy(() =>
  import("../../artifacts/JsonRenderArtifactView").then((module) => ({
    default: module.JsonRenderArtifactView,
  })),
);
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
  busy: mutating,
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
  const detail = read.loading || read.error ? null : read.data?.artifact;
  const loaded =
    saved ??
    (detail?.id === id &&
    detail?.botId === botId &&
    (!draft?.base ||
      (isArtifactDetail(detail) &&
        detail.kind === draft.kind &&
        detail.version >= draft.base.version))
      ? detail
      : null);
  // A policy change doesn't create a content revision. A library refresh may have newer access.
  const listed = items?.find((item) => item.id === id && item.botId === botId);
  const current =
    loaded &&
    listed?.botAccessVersion !== undefined &&
    listed.botReadOnly !== undefined &&
    loaded.botAccessVersion !== undefined &&
    listed.botAccessVersion > loaded.botAccessVersion
      ? { ...loaded, botAccessVersion: listed.botAccessVersion, botReadOnly: listed.botReadOnly }
      : loaded;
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
    listed && listed.version > (draft?.base?.version ?? current?.version ?? listed.version);
  const failedRead = !!draft?.base && !current && !read.loading;
  const conflict =
    isMatterBotConflict(error) ||
    !!newer ||
    failedRead ||
    draft?.issue === "conflict" ||
    !!(draft?.base && current && draft.base.version !== current.version);
  const missing =
    draft?.issue === "not_found" ||
    artifactErrorCode(error) === "not_found" ||
    (dirty && !current && artifactErrorCode(read.error) === "not_found");
  const limit = artifactErrorCode(error) === "limit";
  const tooLong = exceedsMatterArtifactLimit(content);
  const discard = async () =>
    !dirty || (await confirmLoss(gt`Discard your unsaved changes?`, gt`Discard`));
  const editorTitle = useRef<HTMLHeadingElement>(null);
  const { pending, policy, reloadLatest, compare, copy, dialog } = useArtifactRecovery({
    editor: editorTitle,
    config,
    botId,
    id,
    version,
    visible,
    canEdit,
    draft,
    current,
    listed,
    discard,
    canReview:
      visible &&
      canEdit &&
      canRemove &&
      !!listed &&
      listed.kind === kind &&
      !mutating &&
      !read.loading &&
      conflict &&
      !historical &&
      !missing &&
      !tooLong &&
      !!title.trim(),
    onAdopt: (artifact) => {
      if (id !== artifact.id) {
        setId(artifact.id);
        if (!split) setMode((view) => (view === "table" ? view : "preview"));
      }
      setSaved(artifact);
      setVersion(null);
      setError(null);
      setDraft(null);
      onSaved();
    },
    onError: (cause, protectedCopy) => {
      if (draft && artifactErrorCode(cause) === "not_found")
        setDraft({ ...draft, issue: "not_found" });
      else if (protectedCopy && draft?.base && !draft.base.botReadOnly)
        setDraft({ ...draft, base: { ...draft.base, botReadOnly: true } });
      setError(cause);
    },
  });
  const busy = mutating || pending;
  const protectedFromBot = policy?.botReadOnly ?? draft?.base?.botReadOnly ?? false;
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
      ? {
          id: current.id,
          updatedAt: current.updatedAt,
          version: current.version,
          ...(protectedFromBot ? { botReadOnly: true } : {}),
        }
      : null;
    setDraft({ ...(draft ?? { kind, base }), ...value });
  };
  const editable = canEdit && !historical && !busy;
  const canWrite = canEdit && !busy && !tooLong && title.trim() !== "";
  const canSave = canWrite && (dirty || historical || !current);
  const canCopy = dirty || historical;
  const exportFile = () => {
    const file = artifactFile({ kind, title, content });
    downloadBlob(file, file.name);
  };
  const offerExport = dirty && (limit || tooLong);
  const canCommit = canSave && !missing && !conflict && (!id || !!current);
  useBlocker({
    disabled: !dirty && !busy,
    shouldBlockFn: async () => busy || (!canResume && !(await discard())),
    enableBeforeUnload: dirty || busy,
  });

  const save = async (action: "save" | "duplicate" | "recover" = "save") => {
    if (!canWrite || (action === "save" && !canCommit)) return;
    const name = title.trim();
    const input = {
      title: action === "duplicate" ? gt`Copy of ${{ title: name }}`.slice(0, 160).trim() : name,
      content,
    };
    if (action !== "save" && copy) return copy(input.title);
    setBusy(true);
    setError(null);
    try {
      const artifact =
        current && action === "save"
          ? await matterBotArtifactsApi.update(config, botId, current, input)
          : await matterBotArtifactsApi.create(config, botId, {
              ...input,
              kind,
              ...(protectedFromBot || draft?.base?.botReadOnly ? { botReadOnly: true } : {}),
            });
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
  const changeAllowed =
    current?.id === id &&
    current?.botId === botId &&
    current.botAccessVersion !== undefined &&
    current.botReadOnly !== undefined &&
    canEdit &&
    canRemove &&
    visible &&
    !dirty &&
    !historical &&
    !conflict &&
    !missing;
  const stillAllowed = useStableCallback(
    (snapshot: MatterBotArtifactDetail, baseUrl: string) =>
      editorTitle.current !== null &&
      changeAllowed &&
      config.baseUrl === baseUrl &&
      snapshot.id === current?.id &&
      snapshot.botId === current.botId &&
      snapshot.version === current.version &&
      snapshot.botAccessVersion === current.botAccessVersion &&
      snapshot.botReadOnly === current.botReadOnly,
  );
  const changeAccess = async () => {
    if (!current || !changeAllowed || busy) return;
    setBusy(true);
    const allow = current.botReadOnly;
    const message = allow
      ? gt`Allow this bot and its routines to edit “${{ title: current.title }}” again?`
      : gt`Protect “${{ title: current.title }}” from bot edits? The bot and its routines can still read it. People with edit access can make changes.`;
    const confirmed = await (requestConfirmDialog(message, {
      confirmLabel: allow ? gt`Allow bot edits` : gt`Protect`,
      initialFocus: "cancel",
    }) ?? window.confirm(message));
    if (confirmed && stillAllowed(current, config.baseUrl)) {
      try {
        const result = await matterBotArtifactsApi.changeBotAccess(config, botId, current, !allow);
        setSaved(result);
        setError(null);
        onSaved();
      } catch (cause) {
        if (isMatterBotConflict(cause)) {
          setSaved(null);
          setReload((n) => n + 1);
          setError(gt`This artifact changed. Review the latest settings before trying again.`);
          onSaved();
        } else setError(gt`Couldn’t change bot access. Reopen the artifact and try again.`);
      }
    }
    setBusy(false);
  };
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
    kind === "doc"
      ? gt`New document`
      : kind === "html"
        ? gt`New HTML page`
        : kind === "ui"
          ? gt`New interactive UI`
          : gt`New React app`;
  const sourceLabel = kind === "doc" ? gt`Markdown` : kind === "ui" ? gt`JSON` : gt`Source`;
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
      {scheduling && owner?.projectId && current && canEdit && !protectedFromBot ? (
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
        {protectedFromBot ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  role="img"
                  aria-label={gt`Read-only for bot`}
                  className="flex shrink-0 text-muted-foreground"
                />
              }
            >
              <LockKeyholeIcon aria-hidden className="size-3.5" />
            </TooltipTrigger>
            <TooltipPopup>{gt`Read-only for bot`}</TooltipPopup>
          </Tooltip>
        ) : null}
        {dirty ? (
          <span className="text-xs text-muted-foreground" role="status">
            <T>Edited</T>
          </span>
        ) : null}
        {owner &&
        current &&
        canEdit &&
        !protectedFromBot &&
        !historical &&
        !missing &&
        !busy &&
        !dirty &&
        !conflict ? (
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
              {current &&
              canEdit &&
              canRemove &&
              !historical &&
              current.botAccessVersion !== undefined &&
              current.botReadOnly !== undefined ? (
                <MenuItem disabled={busy || !changeAllowed} onClick={() => void changeAccess()}>
                  {protectedFromBot ? <LockKeyholeOpenIcon /> : <LockKeyholeIcon />}
                  {protectedFromBot ? gt`Allow bot edits…` : gt`Protect from bot edits…`}
                </MenuItem>
              ) : null}
              {owner?.projectId && current && canEdit && !protectedFromBot && !historical ? (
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
              <MenuItem onClick={exportFile}>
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
      {current || !id || dirty ? (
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
          <span>
            {tooLong
              ? gt`This is too long. An artifact holds 256 KB of text, or 3 MB with its pictures and sound.`
              : limit
                ? gt`This bot has reached an artifact storage limit. Export your work before leaving.`
                : missing
                  ? gt`This artifact was deleted.`
                  : error && !isMatterBotConflict(error)
                    ? matterBotErrorMessage(error)
                    : failedRead
                      ? gt`Couldn’t load the latest version. Your draft is still here.`
                      : gt`A newer version is available.`}
          </span>
          <div className="flex flex-wrap items-center gap-2 empty:hidden">
            {offerExport ? (
              <Button size="xs" onClick={exportFile}>
                <DownloadIcon />
                <T>Export</T>
              </Button>
            ) : null}
            {limit && canEdit && canRemove && canTrash && !busy ? (
              <MatterBotArtifactTrash config={config} botId={botId} onChanged={onSaved} />
            ) : null}
            {compare ? (
              <Button
                size="xs"
                variant={offerExport ? "outline" : "default"}
                disabled={busy}
                onClick={() => void compare()}
              >
                <T>Compare latest</T>
              </Button>
            ) : null}
            {failedRead && !missing ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setReload((n) => n + 1);
                }}
              >
                <T>Retry</T>
              </Button>
            ) : null}
            {conflict && !missing ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void reloadLatest()}
              >
                <T>Load latest</T>
              </Button>
            ) : null}
            {(conflict || missing) && canCopy && canEdit ? (
              <Button
                size="xs"
                variant={compare || offerExport ? "outline" : "default"}
                disabled={!canSave}
                onClick={() => void save("recover")}
              >
                <T>Save a copy</T>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {dialog}
      {loading && !dirty ? (
        <div className="grid flex-1 place-items-center">
          <Spinner />
        </div>
      ) : !shown && (id || historical) && !dirty ? (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground"
          role="alert"
        >
          <T>Couldn’t load this version.</T>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void reloadLatest()}>
            <T>Load latest</T>
          </Button>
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
            {showPreview && !dialog ? (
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
                ) : kind === "ui" ? (
                  <Suspense
                    fallback={
                      <div className="grid flex-1 place-items-center">
                        <Spinner />
                      </div>
                    }
                  >
                    <JsonRenderArtifactView content={content} />
                  </Suspense>
                ) : (
                  <MatterArtifactPreview
                    key={JSON.stringify([id, shown?.version])}
                    kind={kind}
                    content={content}
                    id={id ?? undefined}
                    chat={
                      owner
                        ? { threadRef: owner.threadRef, onAdded: owner.returnToChat }
                        : undefined
                    }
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
