import type { MatterBotArtifact, MatterBotArtifactDetail } from "@t3tools/contracts";
import { useBlocker } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronLeftIcon, DownloadIcon, EllipsisIcon, Trash2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { cn } from "../../../lib/utils";
import ChatMarkdown from "../../ChatMarkdown";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { MatterArtifactPreview } from "./MatterArtifactPreview";
import {
  artifactErrorCode,
  matterBotArtifactsApi,
  type ArtifactDraft,
} from "./matterBotArtifactsApi";
import { isMatterBotConflict, matterBotErrorMessage, useMatterBotsQuery } from "./matterBotsApi";

type Kind = MatterBotArtifact["kind"];
export type ArtifactSelection = { id: string; updatedAt: string } | { kind: Kind };
interface EditorProps {
  config: MatterApiConfig;
  botId: string;
  canEdit: boolean;
  selection: ArtifactSelection;
  visible: boolean;
  items: readonly MatterBotArtifact[] | undefined;
  draft: ArtifactDraft | null;
  setDraft: (draft: ArtifactDraft | null) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  controls: ReactNode;
  onBack: () => void;
  onSaved: () => void;
}

const DOCUMENT_MARKDOWN = { inert: true };
const extension = { doc: "md", html: "html", react: "jsx" };

function confirmLoss(message: string, confirmLabel: string) {
  return (
    requestConfirmDialog(message, { variant: "destructive", confirmLabel }) ??
    window.confirm(message)
  );
}

function exportFile(kind: Kind, title: string, content: string) {
  const name =
    title
      .trim()
      .replace(/[\\/:*?"<>|]/g, "-")
      .replace(/^\.+/, "") || "artifact";
  const suffix = "." + extension[kind];
  downloadBlob(
    new Blob([content], { type: "text/plain;charset=utf-8" }),
    name.toLowerCase().endsWith(suffix) ? name : name + suffix,
  );
}

export function MatterBotArtifactEditor({
  config,
  botId,
  canEdit,
  selection,
  visible,
  items,
  draft,
  setDraft,
  busy,
  setBusy,
  controls,
  onBack,
  onSaved,
}: EditorProps) {
  const gt = useGT();
  const [id, setId] = useState("id" in selection ? selection.id : null);
  const [reload, setReload] = useState(0);
  const [saved, setSaved] = useState<MatterBotArtifactDetail | null>(null);
  const read = useMatterBotsQuery(id && !saved ? JSON.stringify([id, reload]) : null, (signal) =>
    matterBotArtifactsApi.read(config, botId, id!, signal),
  );
  const current = saved ?? (read.loading || read.error ? null : read.data);
  const [version, setVersion] = useState<number | null>(null);
  const past = useMatterBotsQuery(
    current && version ? JSON.stringify([current.id, version, reload]) : null,
    (signal) => matterBotArtifactsApi.read(config, botId, id!, signal, version!),
  );
  const historical = version !== null;
  const shown = historical ? (past.loading || past.error ? null : past.data) : current;
  const title = draft?.title ?? shown?.title ?? "";
  const content = draft?.content ?? shown?.content ?? "";
  const kind = current?.kind ?? ("kind" in selection ? selection.kind : "doc");
  const dirty =
    draft !== null && (title !== (current?.title ?? "") || content !== (current?.content ?? ""));
  const [mode, setMode] = useState<"preview" | "source">(id ? "preview" : "source");
  const [error, setError] = useState<unknown>(null);
  const newer =
    current && items?.find((item) => item.id === current.id && item.version > current.version);
  const conflict = isMatterBotConflict(error) || !!newer;
  const missing = artifactErrorCode(error) === "not_found";
  const limit = artifactErrorCode(error) === "limit";
  const maxBytes = 256 * 1024;
  const tooLong =
    content.length * 3 > maxBytes && new TextEncoder().encode(content).length > maxBytes;
  const editable = canEdit && !historical && !busy;
  const canSave =
    canEdit && !busy && !tooLong && title.trim() !== "" && (dirty || historical || !current);
  const canCopy = dirty || historical;
  const discard = async () =>
    !dirty || (await confirmLoss(gt`Discard your unsaved changes?`, gt`Discard`));
  useBlocker({
    disabled: !dirty && !busy,
    shouldBlockFn: async () => busy || !(await discard()),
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
  const save = async (copy = false) => {
    if (!canSave || ((missing || conflict) && !copy)) return;
    setBusy(true);
    setError(null);
    const input = { title: title.trim(), content };
    try {
      const artifact =
        current && !copy
          ? await matterBotArtifactsApi.update(config, botId, current, input)
          : await matterBotArtifactsApi.create(config, botId, { ...input, kind });
      setId(artifact.id);
      setSaved(artifact);
      setVersion(null);
      setDraft(null);
      setMode("preview");
      onSaved();
    } catch (cause) {
      setError(cause);
    }
    setBusy(false);
  };
  const remove = async () => {
    if (!current || !editable || dirty) return;
    setBusy(true);
    if (
      await confirmLoss(
        gt`Delete “${{ title: current.title }}” and all its versions? This can’t be undone.`,
        gt`Delete`,
      )
    ) {
      try {
        await matterBotArtifactsApi.remove(config, botId, current);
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
          return { value: number, label: gt`Version ${{ version: number }}` };
        })
      : [];
  const newTitle =
    kind === "doc" ? gt`New document` : kind === "html" ? gt`New HTML page` : gt`New React app`;
  const sourceLabel = kind === "doc" ? gt`Markdown` : gt`Source`;
  const heading = title.trim() || (id ? gt`Artifact` : newTitle);
  if (!visible) return null;
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "s") {
          event.preventDefault();
          if (!historical && !event.repeat) void save();
        }
      }}
    >
      <div className="flex shrink-0 items-center gap-1 border-b px-3 py-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={gt`Back to artifacts`}
          disabled={busy}
          onClick={async () => {
            if (await discard()) onBack();
          }}
        >
          <ChevronLeftIcon />
        </Button>
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{heading}</h2>
        {dirty ? (
          <span
            className="size-1.5 shrink-0 rounded-full bg-(--mk-accent)"
            role="status"
            aria-label={gt`Edited`}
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
              <MenuItem onClick={() => exportFile(kind, title, content)}>
                <DownloadIcon />
                <T>Export</T>
              </MenuItem>
              {current && !historical && canEdit ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    variant="destructive"
                    disabled={busy || dirty || conflict || missing}
                    onClick={() => void remove()}
                  >
                    <Trash2Icon />
                    <T>Delete artifact…</T>
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>
        ) : null}
        {controls}
      </div>
      {current || !id ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
          <MatterSegmented<"preview" | "source">
            label={gt`Artifact view`}
            value={mode}
            options={[
              { value: "preview", label: gt`Preview` },
              { value: "source", label: sourceLabel },
            ]}
            onChange={setMode}
          />
          <div className="ms-auto flex items-center gap-1.5">
            {current && versions.length > 0 ? (
              <Select
                items={versions}
                disabled={busy || dirty}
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
              <span className="text-xs text-muted-foreground">{gt`Version ${{ version: current.version }}`}</span>
            ) : null}
            {canEdit && !historical && (dirty || !current) ? (
              <Button
                size="xs"
                disabled={!canSave || conflict || missing}
                onClick={() => void save()}
              >
                <T>Save</T>
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {error || tooLong || newer ? (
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
          {conflict && !missing ? (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void reloadLatest()}>
              <T>Load latest</T>
            </Button>
          ) : null}
          {(conflict || missing) && canCopy && canEdit ? (
            <Button size="xs" disabled={!canSave} onClick={() => void save(true)}>
              <T>Save a copy</T>
            </Button>
          ) : null}
        </div>
      ) : null}
      {loading ? (
        <div className="grid flex-1 place-items-center">
          <Spinner />
        </div>
      ) : !shown && (id || historical) ? (
        <div
          className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground"
          role="alert"
        >
          <T>Couldn’t load this version.</T>
          <Button size="sm" variant="outline" onClick={() => void reloadLatest()}>
            <T>Load latest</T>
          </Button>
        </div>
      ) : (
        <>
          {historical && canEdit ? (
            <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2 text-xs">
              <T>Previous version</T>
              <Button
                size="xs"
                variant="outline"
                disabled={!canSave || conflict || missing}
                onClick={() => void save()}
              >
                <T>Restore as new version</T>
              </Button>
            </div>
          ) : null}
          {mode === "source" ? (
            <>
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
                    onChange={(event) => setDraft({ title: event.target.value, content })}
                  />
                </div>
              ) : null}
              <textarea
                aria-label={sourceLabel}
                readOnly={!editable}
                spellCheck={kind === "doc"}
                autoCapitalize="off"
                autoCorrect="off"
                className={cn(
                  "min-h-24 flex-1 resize-none bg-transparent p-4 text-sm leading-relaxed outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/40",
                  kind !== "doc" && "font-mono",
                )}
                value={content}
                placeholder={
                  kind === "doc"
                    ? gt`Write in Markdown…`
                    : kind === "html"
                      ? gt`Enter HTML…`
                      : gt`Enter React source…`
                }
                onChange={(event) => setDraft({ title, content: event.target.value })}
              />
            </>
          ) : !content.trim() ? (
            <div className="grid flex-1 place-items-center text-sm text-muted-foreground">
              <T>Nothing to preview</T>
            </div>
          ) : kind === "doc" ? (
            <article className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto px-6 py-5 select-text">
              <ChatMarkdown
                text={content}
                cwd={undefined}
                parseRawHtml={false}
                extensions={DOCUMENT_MARKDOWN}
                className="mx-auto max-w-prose"
              />
            </article>
          ) : (
            <MatterArtifactPreview kind={kind} content={content} />
          )}
        </>
      )}
    </div>
  );
}
