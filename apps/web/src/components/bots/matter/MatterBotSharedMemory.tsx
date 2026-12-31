/* oxlint-disable shadcn/no-unknown-classes -- the `mbp-*` classes come from the fork stylesheet matter/bots.css, which loads outside Tailwind. */
import {
  isDeletableSharedMemoryDocument,
  type MatterBotMemoryFile,
} from "@t3tools/contracts/matterNativeBots";
import { FileTextIcon, PlusIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { useRef, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { cn } from "../../../lib/utils";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../ui/alert";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { memoryFileTitle } from "./matterBotMemoryLines.logic";
import {
  bumpMatterBots,
  isMatterBotConflict,
  isMatterBotRouteMissing,
  isSharedMemoryUnsupported,
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";

type SharedGroup = "core" | "topics" | "playbooks";
const GROUP_LABELS: Record<SharedGroup, string | Msg> = {
  core: msg({ context: "bot memory section" })`Core`,
  topics: msg({ context: "bot memory section" })`Topics`,
  playbooks: msg({ context: "bot memory section" })`Playbooks`,
};
const GROUP_ORDER: readonly SharedGroup[] = ["core", "topics", "playbooks"];
const NEW_SHARED_FILE = /^(topics|playbooks)\/[\w-][\w.-]{0,120}\.md$/;

function groupOf(path: string): SharedGroup {
  const folder = path.split("/")[0];
  return folder === "topics" || folder === "playbooks" ? folder : "core";
}

function newFilePath(input: string): string {
  const trimmed = input.trim().replace(/\s+/g, "-");
  const withFolder = trimmed.includes("/") ? trimmed : `topics/${trimmed}`;
  return withFolder.endsWith(".md") ? withFolder : `${withFolder}.md`;
}

interface SharedDoc {
  readonly path: string;
  /** Null for a file not saved yet. */
  readonly sha: string | null;
  readonly revision: number | null;
  readonly base: string;
  readonly draft: string;
}

async function latestSharedVersion(config: MatterApiConfig, path: string) {
  try {
    const latest = await matterBotsApi.readSharedMemory(config, path);
    return { sha: latest.file.sha256, revision: latest.file.revision ?? null };
  } catch (error) {
    if (isMatterBotRouteMissing(error)) return { sha: null, revision: null };
    throw error;
  }
}

function revealLine(node: HTMLTextAreaElement, line: number) {
  const lines = node.value.split("\n");
  const index = Math.min(line, lines.length) - 1;
  const start = lines.slice(0, index).reduce((sum, text) => sum + text.length + 1, 0);
  node.focus({ preventScroll: true });
  node.setSelectionRange(start, start + (lines[index]?.length ?? 0));
  const height = Number.parseFloat(getComputedStyle(node).lineHeight) || 20;
  node.scrollTop = Math.max(0, index * height - node.clientHeight / 3);
}

/**
 * Host-wide shared memory editor: notes every bot on this machine reads and updates.
 * Uses optimistic revision + SHA-256 checks so concurrent bot updates are never silently clobbered.
 */
export function MatterBotSharedMemory({
  config,
  canRead,
  canEdit,
  initialFile,
  initialLine,
  headerSlot,
}: {
  readonly config: MatterApiConfig;
  readonly canRead: boolean;
  readonly canEdit: boolean;
  readonly initialFile?: string | undefined;
  readonly initialLine?: number | undefined;
  readonly headerSlot?: (canLeave: () => Promise<boolean>) => React.ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const revision = useMatterBotsRevision();
  const [listRetries, setListRetries] = useState(0);
  const files = useMatterBotsQuery(canRead ? `shared:${revision}:${listRetries}` : null, () =>
    matterBotsApi.sharedMemoryFiles(config),
  );
  const list = files.data ?? [];
  const [picked, setPicked] = useState<string | null>(initialFile ?? null);
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const lineTarget = useRef(
    initialFile && initialLine ? { path: initialFile, line: initialLine } : null,
  );
  const path = picked ?? list.find((file) => file.path === "MEMORY.md")?.path ?? list[0]?.path;
  const [reloads, setReloads] = useState(0);
  const [edit, setEdit] = useState<SharedDoc | null>(null);
  const read = useMatterBotsQuery(
    canRead && path && !(edit?.path === path && edit.sha === null)
      ? `shared:${path}:${reloads}`
      : null,
    () => matterBotsApi.readSharedMemory(config, path!),
  );
  const doc: SharedDoc | null =
    edit?.path === path
      ? edit
      : path && !read.loading && !read.error && read.data && read.data.file.path === path
        ? {
            path,
            sha: read.data.file.sha256,
            revision: read.data.file.revision ?? null,
            base: read.data.content,
            draft: read.data.content,
          }
        : null;
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const dirty = doc !== null && doc.draft !== doc.base;

  const confirmDiscard = async (leavingScope = false) => {
    if (saving) return false;
    const discardPath =
      doc && (dirty || conflict || doc.sha === null) ? doc.path : leavingScope && creating?.trim();
    if (!discardPath) return true;
    const message = gt`Discard your changes to ${{ path: discardPath }}?`;
    return (
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message)
    );
  };
  const open = async (next: string, line?: number) => {
    if (next === path) {
      if (line && textarea.current) revealLine(textarea.current, line);
      return;
    }
    if (!(await confirmDiscard())) return;
    lineTarget.current = line ? { path: next, line } : null;
    setEdit(null);
    setConflict(false);
    setPicked(next);
  };
  const reload = () => {
    setEdit((current) => (current === edit ? null : current));
    setConflict(false);
    setReloads((count) => count + 1);
  };
  const save = async (overwrite = false) => {
    if (!doc || saving || !canEdit || (!dirty && doc.sha !== null)) return;
    setSaving(true);
    try {
      const target = overwrite
        ? await latestSharedVersion(config, doc.path)
        : { sha: doc.sha, revision: doc.revision };
      const file = await matterBotsApi.writeSharedMemory(config, {
        path: doc.path,
        content: doc.draft,
        expectedSha256: target.sha,
        expectedRevision: target.revision,
        scope: "shared",
      });
      setEdit({
        ...doc,
        sha: file.sha256,
        revision: file.revision ?? null,
        base: doc.draft,
      });
      setConflict(false);
      bumpMatterBots();
    } catch (error) {
      if (isMatterBotConflict(error)) setConflict(true);
      else
        toastManager.add({
          type: "error",
          title: gt`Could not save ${{ path: doc.path }}`,
          description: matterBotErrorMessage(error),
        });
    }
    setSaving(false);
  };
  const remove = async () => {
    if (
      !doc ||
      saving ||
      !canEdit ||
      doc.sha === null ||
      !isDeletableSharedMemoryDocument(doc.path)
    )
      return;
    const message = gt`Delete shared memory file ${{ path: doc.path }}?`;
    if (!(
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message)
    ))
      return;
    setSaving(true);
    try {
      await matterBotsApi.deleteSharedMemory(config, doc.path, {
        ...(doc.revision !== null ? { expectedRevision: doc.revision } : {}),
        expectedSha256: doc.sha,
      });
      setEdit(null);
      setPicked(null);
      setConflict(false);
      bumpMatterBots();
    } catch (error) {
      if (isMatterBotConflict(error)) setConflict(true);
      else
        toastManager.add({
          type: "error",
          title: gt`Could not delete ${{ path: doc.path }}`,
          description: matterBotErrorMessage(error),
        });
    }
    setSaving(false);
  };
  const create = async () => {
    if (creating === null) return;
    const next = newFilePath(creating);
    if (!NEW_SHARED_FILE.test(next)) {
      toastManager.add({
        type: "error",
        title: gt`Use a name like topics/deploys or playbooks/release`,
      });
      return;
    }
    if (!(await confirmDiscard())) return;
    setCreating(null);
    setConflict(false);
    setPicked(next);
    setEdit(
      list.some((file) => file.path === next)
        ? null
        : {
            path: next,
            sha: null,
            revision: null,
            base: "",
            draft: `# ${next.split("/")[1]!.replace(/\.md$/, "")}\n\n`,
          },
    );
  };

  if (!canRead) {
    return (
      <p className="p-4 text-sm text-muted-foreground">{gt`This device can’t read bots on this machine.`}</p>
    );
  }
  const unsupported = isSharedMemoryUnsupported(files.error);
  const opening = read.loading;
  const shown: readonly MatterBotMemoryFile[] =
    doc && doc.sha === null && !list.some((file) => file.path === doc.path)
      ? [...list, { path: doc.path, sha256: "", bytes: 0, updatedAt: "", scope: "shared" }]
      : list;
  const groups = GROUP_ORDER.map((group) => ({
    group,
    files: shown
      .filter((file) => groupOf(file.path) === group)
      .sort((a, b) => a.path.localeCompare(b.path)),
  })).filter((entry) => entry.files.length > 0);
  const canDelete =
    canEdit && doc !== null && doc.sha !== null && isDeletableSharedMemoryDocument(doc.path);

  return (
    <div className="mbp-memory flex min-h-0 flex-1" data-matter-shared-memory="">
      <nav
        className="mbp-files flex w-60 shrink-0 flex-col overflow-y-auto"
        aria-label={gt`Shared memory files`}
      >
        {headerSlot?.(() => confirmDiscard(true))}
        <div className="mbp-files-head flex items-center justify-between">
          <span>
            <T>Shared files</T>
          </span>
          {canEdit && !unsupported ? (
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={saving}
              aria-label={gt`New shared memory file`}
              onClick={() => setCreating(creating === null ? "" : null)}
            >
              <PlusIcon />
            </Button>
          ) : null}
        </div>
        <p className="px-2.5 pb-2 text-xs text-muted-foreground">
          <T>Every bot on this machine reads shared memory.</T>
        </p>
        {canEdit && creating !== null ? (
          <form
            className="px-2 pb-2"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <Input
              size="sm"
              autoFocus
              value={creating}
              aria-label={gt`New file name`}
              placeholder={gt`topics/team-notes`}
              onChange={(event) => setCreating(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setCreating(null);
                }
              }}
            />
          </form>
        ) : null}
        {files.error && !files.loading && !unsupported ? (
          <div role="alert" className="px-2.5 py-2 text-sm">
            <p>{matterBotErrorMessage(files.error)}</p>
            <Button
              size="xs"
              variant="outline"
              onClick={() => setListRetries((n) => n + 1)}
            >{gt`Retry`}</Button>
          </div>
        ) : null}
        {files.loading && !files.data ? (
          <div className="grid place-items-center py-6">
            <Spinner />
          </div>
        ) : null}
        {groups.map(({ group, files: entries }) => (
          <div key={group} className="mbp-files-group">
            <h3>{m(GROUP_LABELS[group])}</h3>
            <ul>
              {entries.map((file) => (
                <li key={file.path}>
                  <button
                    type="button"
                    aria-current={path === file.path ? "true" : undefined}
                    className="mbp-file"
                    onClick={() => void open(file.path)}
                  >
                    <FileTextIcon aria-hidden />
                    <span className="truncate">
                      {group === "core"
                        ? memoryFileTitle(file.path, gt)
                        : file.path.slice(group.length + 1)}
                    </span>
                    {doc?.path === file.path && dirty ? (
                      <span className="mbp-dirty" aria-label={gt`Edited`} />
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <section className="mbp-editor flex min-w-0 flex-1 flex-col" aria-label={doc?.path}>
        {doc ? (
          <>
            <header className="mbp-editor-head flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium text-sm">
                {gt`Shared · ${{ path: doc.path }}`}
              </span>
              <span className="text-muted-foreground text-xs" role="status">
                {!canEdit
                  ? gt`Read-only`
                  : saving
                    ? gt`Saving…`
                    : doc.sha === null
                      ? gt`New file`
                      : dirty
                        ? gt`Edited`
                        : gt`Saved`}
              </span>
              {canDelete ? (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  disabled={saving}
                  aria-label={gt`Delete ${{ path: doc.path }}`}
                  onClick={() => void remove()}
                >
                  <Trash2Icon />
                </Button>
              ) : null}
              {canEdit && (dirty || saving || doc.sha === null) ? (
                <>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!dirty || saving}
                    onClick={() => setEdit({ ...doc, draft: doc.base })}
                  >
                    <T>Revert</T>
                  </Button>
                  <Button
                    size="xs"
                    disabled={(!dirty && doc.sha !== null) || saving || conflict}
                    onClick={() => void save()}
                  >
                    <T>Save</T>
                  </Button>
                </>
              ) : null}
            </header>
            {conflict && canEdit ? (
              <div className="mbp-conflict chat-banner-lane">
                <Alert variant="warning">
                  <TriangleAlertIcon />
                  <AlertTitle>
                    <T>This file changed while you were editing</T>
                  </AlertTitle>
                  <AlertDescription>
                    <T>A newer version of this file was saved. Your edits are still here.</T>
                  </AlertDescription>
                  <AlertAction>
                    <Button size="xs" variant="outline" disabled={saving} onClick={reload}>
                      <T>Load theirs</T>
                    </Button>
                    <Button
                      size="xs"
                      disabled={saving || (!dirty && doc.sha !== null)}
                      onClick={() => void save(true)}
                    >
                      <T>Keep mine</T>
                    </Button>
                  </AlertAction>
                </Alert>
              </div>
            ) : null}
            <textarea
              ref={(node) => {
                textarea.current = node;
                const target = lineTarget.current;
                if (!node || !target || target.path !== doc.path) return;
                lineTarget.current = null;
                revealLine(node, target.line);
              }}
              readOnly={!canEdit || saving}
              value={doc.draft}
              spellCheck={false}
              aria-label={gt`Contents of ${{ path: doc.path }}`}
              className={cn("mbp-text min-h-0 flex-1 resize-none", opening && "opacity-60")}
              onChange={(event) => setEdit({ ...doc, draft: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "s" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  if (!conflict) void save();
                }
              }}
            />
          </>
        ) : (
          <div className="grid flex-1 place-items-center text-muted-foreground text-sm">
            {opening || files.loading ? (
              <Spinner />
            ) : unsupported ? (
              gt`Update Matter on this machine to use shared memory.`
            ) : read.error ? (
              <div role="alert">
                <p>{matterBotErrorMessage(read.error)}</p>
                <Button size="xs" variant="outline" onClick={reload}>{gt`Retry`}</Button>
              </div>
            ) : files.error ? null : (
              <T>No shared memory files yet.</T>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
