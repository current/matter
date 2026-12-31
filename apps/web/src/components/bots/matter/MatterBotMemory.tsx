/* oxlint-disable shadcn/no-unknown-classes -- the `mbp-*` classes come from the fork stylesheet matter/bots.css, which loads outside Tailwind. */
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type {
  MatterBotMemoryFile,
  MatterBotMemoryOwnerScope,
  MatterBotWithActivity,
} from "@t3tools/contracts/matterNativeBots";
import { replaceThreadLinks } from "@t3tools/shared/threadLinks";
import { useSearch } from "@tanstack/react-router";
import { FileTextIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { useRef, useState } from "react";

import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { MatterBotRecall } from "./MatterBotRecall";
import { MatterBotSharedMemory } from "./MatterBotSharedMemory";
import type { MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { cn } from "../../../lib/utils";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../ui/alert";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import {
  bumpMatterBots,
  isMatterBotConflict,
  isMatterBotRouteMissing,
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";

type Group = "core" | "topics" | "playbooks" | "journal";
const GROUP_LABELS: Record<Group, string | Msg> = {
  core: msg({ context: "bot memory section" })`Core`,
  topics: msg({ context: "bot memory section" })`Topics`,
  playbooks: msg({ context: "bot memory section" })`Playbooks`,
  journal: msg({ context: "bot memory section" })`Journal`,
};
const GROUP_ORDER: readonly Group[] = ["core", "topics", "playbooks", "journal"];
const NEW_FILE = /^(topics|playbooks)\/[\w-][\w.-]{0,120}\.md$/;

function groupOf(path: string): Group {
  const folder = path.split("/")[0];
  return folder === "topics" || folder === "playbooks" || folder === "journal" ? folder : "core";
}

/** "deploys" → "topics/deploys.md"; a folder or extension the person typed is kept. */
function newFilePath(input: string): string {
  const trimmed = input.trim().replace(/\s+/g, "-");
  const withFolder = trimmed.includes("/") ? trimmed : `topics/${trimmed}`;
  return withFolder.endsWith(".md") ? withFolder : `${withFolder}.md`;
}

interface Doc {
  readonly path: string;
  /** Null for a file not saved yet. */
  readonly sha: string | null;
  readonly revision: number | null;
  readonly base: string;
  readonly draft: string;
}

async function latestVersion(config: MatterApiConfig, botId: string, path: string) {
  try {
    const latest = await matterBotsApi.readMemory(config, botId, path);
    return { sha: latest.file.sha256, revision: latest.file.revision ?? null };
  } catch (error) {
    if (isMatterBotRouteMissing(error)) return { sha: null, revision: null };
    throw error;
  }
}

const RUN_LINE = /^(.*) \((completed|failed|cancelled|interrupted|rolled_back)\)$/;

type MemoryExcerpt =
  | { readonly kind: "run"; readonly chat: string; readonly status: string }
  | { readonly kind: "text"; readonly text: string };

// Journals append a line per run. Other files have no per-line history, so show a current excerpt.
function memoryExcerpt(content: string): MemoryExcerpt | null {
  const lines = content.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  const line = lines.findLast((value) => value.trim() && !/^\s*#/.test(value))?.trim();
  if (!line) return null;
  const text = replaceThreadLinks(line.replace(/^[-*+] +/, ""), (_, label) => label ?? "");
  // The host's run line (MatterBotEventRouter): a link to the chat, then how the run ended.
  const run = line.startsWith("- [") ? RUN_LINE.exec(text) : null;
  if (run?.[1] && run[2]) return { kind: "run", chat: run[1], status: run[2] };
  const plain = text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .trim();
  return { kind: "text", text: plain.length > 140 ? plain.slice(0, 139) + "…" : plain };
}

function recentFiles(files: readonly MatterBotMemoryFile[]) {
  const latest = new Map<string, MatterBotMemoryFile>();
  for (const file of files) {
    if (file.path === "IDENTITY.md" || !file.bytes || !Number.isFinite(Date.parse(file.updatedAt)))
      continue;
    const kind = file.path.startsWith("journal/") ? "journal" : "note";
    const previous = latest.get(kind);
    if (!previous || file.updatedAt > previous.updatedAt) latest.set(kind, file);
  }
  return [...latest.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function RecentMemoryFile({
  config,
  botId,
  file,
  active,
  botName,
  savedContent,
  onOpen,
}: {
  config: MatterApiConfig;
  botId: string;
  botName: string;
  file: MatterBotMemoryFile;
  active: boolean;
  savedContent: string | undefined;
  onOpen: (path: string) => Promise<void>;
}) {
  const preview = useMatterBotsQuery(!active && file.bytes <= 64 * 1024 ? file.sha256 : null, () =>
    matterBotsApi.readMemory(config, botId, file.path),
  );
  const content = active
    ? savedContent
    : preview.data?.file.sha256 === file.sha256 && !preview.error
      ? preview.data.content
      : undefined;
  const gt = useGT();
  const found = content && file.bytes <= 64 * 1024 ? memoryExcerpt(content) : null;
  const chat = found?.kind === "run" && found.chat !== botName ? found.chat : gt`Main`;
  const excerpt =
    found?.kind === "run"
      ? found.status === "completed"
        ? gt`${{ botName }} finished a turn in ${{ chat }}`
        : found.status === "failed"
          ? gt`${{ botName }}’s turn in ${{ chat }} failed`
          : gt`${{ botName }}’s turn in ${{ chat }} was stopped`
      : (found?.text ?? "");
  const date = new Date(file.updatedAt);
  return (
    <li>
      <button type="button" className="mbp-mail" onClick={() => void onOpen(file.path)}>
        <span className="mbp-mail-who">{file.path}</span>
        {excerpt ? (
          <span className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">
            {excerpt}
          </span>
        ) : null}
        <time dateTime={file.updatedAt} className="mbp-mail-time">
          {date.toLocaleString([], {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </time>
      </button>
    </li>
  );
}

/** The bot's memory files: a source list beside a plain-text editor that saves against the version it read. */
/** Selects a 1-based line of the editor and scrolls it to the upper third. */
function revealLine(node: HTMLTextAreaElement, line: number) {
  const lines = node.value.split("\n");
  const index = Math.min(line, lines.length) - 1;
  const start = lines.slice(0, index).reduce((sum, text) => sum + text.length + 1, 0);
  node.focus({ preventScroll: true });
  node.setSelectionRange(start, start + (lines[index]?.length ?? 0));
  const height = Number.parseFloat(getComputedStyle(node).lineHeight) || 20;
  node.scrollTop = Math.max(0, index * height - node.clientHeight / 3);
}

interface MemoryProps {
  config: MatterApiConfig;
  initialFile?: string | undefined;
  /** With `initialFile`: the 1-based line to select once the file opens. */
  initialLine?: number | undefined;
  initialScope?: MatterBotMemoryOwnerScope | undefined;
  bot: Pick<MatterBotWithActivity, "id" | "name">;
}

export function MatterBotMemory(props: MemoryProps) {
  const primaryId = usePrimaryEnvironmentId();
  const selected = useSearch({
    from: "/_chat/bots/matter/$botId",
    select: (search) => search.environmentId,
  });
  const hostId = selected ?? primaryId;
  const canRead = useEnvironmentScope(hostId, AuthOrchestrationReadScope);
  const canEdit = useEnvironmentScope(hostId, AuthOrchestrationOperateScope);
  return <MemoryEditor {...props} canRead={canRead} canEdit={canEdit} />;
}

export function MemoryEditor({
  config,
  bot,
  initialFile,
  initialLine,
  initialScope = "personal",
  canRead,
  canEdit,
}: MemoryProps & { canRead: boolean; canEdit: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const [scope, setScope] = useState<MatterBotMemoryOwnerScope>(initialScope);
  const [sharedTarget, setSharedTarget] = useState<{
    readonly file?: string | undefined;
    readonly line?: number | undefined;
    readonly nonce: number;
  }>(() => ({
    file: initialScope === "shared" ? initialFile : undefined,
    line: initialScope === "shared" ? initialLine : undefined,
    nonce: 0,
  }));
  const revision = useMatterBotsRevision();
  const files = useMatterBotsQuery(
    canRead && scope === "personal" ? `${bot.id}:${revision}` : null,
    () => matterBotsApi.memoryFiles(config, bot.id),
  );
  const list = files.data ?? [];
  const [picked, setPicked] = useState<string | null>(
    initialScope === "personal" ? (initialFile ?? null) : null,
  );
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const lineTarget = useRef(
    initialScope === "personal" && initialFile && initialLine
      ? { path: initialFile, line: initialLine }
      : null,
  );
  const path = picked ?? list.find((file) => file.path === "MEMORY.md")?.path ?? list[0]?.path;
  const [reloads, setReloads] = useState(0);
  // An edit is kept per path; until there is one, the file shows as the host last read it.
  const [edit, setEdit] = useState<Doc | null>(null);
  const read = useMatterBotsQuery(
    canRead && scope === "personal" && path && !(edit?.path === path && edit.sha === null)
      ? `${bot.id}:${path}:${reloads}`
      : null,
    () => matterBotsApi.readMemory(config, bot.id, path!),
  );
  const doc: Doc | null =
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
  const open = async (
    next: string,
    line?: number,
    nextScope: MatterBotMemoryOwnerScope = "personal",
  ) => {
    if (nextScope === "shared") {
      if (!(await confirmDiscard())) return;
      setEdit(null);
      setConflict(false);
      setSharedTarget((current) => ({ file: next, line, nonce: current.nonce + 1 }));
      setScope("shared");
      return;
    }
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
  const switchScope = async (next: MatterBotMemoryOwnerScope, canLeave: () => Promise<boolean>) => {
    if (next === scope) return;
    if (!(await canLeave())) return;
    setCreating(null);
    setEdit(null);
    setConflict(false);
    setScope(next);
  };
  const reload = () => {
    // Forget can finish after another file was opened or a new edit was made.
    setEdit((current) => (current === edit ? null : current));
    setConflict(false);
    setReloads((count) => count + 1);
  };
  const save = async (overwrite = false) => {
    if (!doc || saving || !canEdit || (!dirty && doc.sha !== null)) return;
    setSaving(true);
    try {
      const target = overwrite
        ? await latestVersion(config, bot.id, doc.path)
        : { sha: doc.sha, revision: doc.revision };
      const file = await matterBotsApi.writeMemory(config, bot.id, {
        path: doc.path,
        content: doc.draft,
        expectedSha256: target.sha,
        ...(target.revision !== null ? { expectedRevision: target.revision } : {}),
        scope: "personal",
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
  const create = async () => {
    if (creating === null) return;
    const next = newFilePath(creating);
    if (!NEW_FILE.test(next)) {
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
  const scopeSwitcher = (canLeave: () => Promise<boolean>) => (
    <div className="px-2 pt-2 pb-1">
      <MatterSegmented
        label={gt`Memory scope`}
        value={scope}
        options={[
          { value: "personal", label: gt({ context: "bot memory scope" })`Personal` },
          { value: "shared", label: gt({ context: "bot memory scope" })`Shared` },
        ]}
        onChange={(next) => void switchScope(next, canLeave)}
      />
    </div>
  );
  if (scope === "shared") {
    return (
      <MatterBotSharedMemory
        key={sharedTarget.nonce}
        config={config}
        canRead={canRead}
        canEdit={canEdit}
        initialFile={sharedTarget.file}
        initialLine={sharedTarget.line}
        headerSlot={scopeSwitcher}
      />
    );
  }
  if (!canRead) {
    return (
      <p className="p-4 text-sm text-muted-foreground">{gt`This device can’t read bots on this machine.`}</p>
    );
  }
  const opening = read.loading;
  const recent = files.error ? [] : recentFiles(list);

  const shown: MatterBotMemoryFile[] =
    doc && doc.sha === null && !list.some((file) => file.path === doc.path)
      ? [...list, { path: doc.path, sha256: "", bytes: 0, updatedAt: "" }]
      : list;
  const groups = GROUP_ORDER.map((group) => ({
    group,
    files: shown
      .filter((file) => groupOf(file.path) === group)
      .sort((a, b) =>
        group === "journal" ? b.path.localeCompare(a.path) : a.path.localeCompare(b.path),
      ),
  })).filter((entry) => entry.files.length > 0);

  return (
    <div className="mbp-memory flex min-h-0 flex-1" data-matter-bot-memory="">
      <nav
        className="mbp-files flex w-60 shrink-0 flex-col overflow-y-auto"
        aria-label={gt`Memory files`}
      >
        {scopeSwitcher(() => confirmDiscard(true))}
        <div className="mbp-files-head flex items-center justify-between">
          <span>
            <T>Files</T>
          </span>
          {canEdit ? (
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={saving}
              aria-label={gt`New memory file`}
              onClick={() => setCreating(creating === null ? "" : null)}
            >
              <PlusIcon />
            </Button>
          ) : null}
        </div>
        {canEdit ? (
          <MatterBotRecall
            config={config}
            botId={bot.id}
            onOpenFile={open}
            confirmDiscard={confirmDiscard}
            onForget={() => {
              reload();
              bumpMatterBots();
            }}
          />
        ) : null}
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
              placeholder={gt`topics/deploys`}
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
        {files.loading && !files.data ? (
          <div className="grid place-items-center py-6">
            <Spinner />
          </div>
        ) : null}
        {recent.length > 0 ? (
          <div className="mbp-files-group">
            <h3>{gt`Recent changes`}</h3>
            <ul>
              {recent.map((file) => (
                <RecentMemoryFile
                  key={file.path}
                  config={config}
                  botId={bot.id}
                  botName={bot.name}
                  file={file}
                  active={path === file.path}
                  savedContent={
                    doc?.path === file.path && doc.sha === file.sha256 ? doc.base : undefined
                  }
                  onOpen={open}
                />
              ))}
            </ul>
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
                      {group === "core" ? file.path : file.path.slice(group.length + 1)}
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
              <span className="min-w-0 flex-1 truncate font-medium text-sm">{doc.path}</span>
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
              {/* Nothing to save: the status alone, as a document window shows it. */}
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
              // chat-banner-lane gives it the timeline banners' native anatomy (matter/native-chatheader.css).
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
            ) : read.error || files.error ? (
              matterBotErrorMessage(read.error ?? files.error)
            ) : (
              <T>No memory files yet.</T>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
