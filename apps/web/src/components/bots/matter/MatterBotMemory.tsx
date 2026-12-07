/* oxlint-disable shadcn/no-unknown-classes -- the `mbp-*` classes come from the fork stylesheet matter/bots.css, which loads outside Tailwind. */
import type { MatterBotMemoryFile, MatterBotWithActivity } from "@t3tools/contracts";
import { FileTextIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { useState } from "react";

import { MatterBotRecall } from "./MatterBotRecall";
import type { MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { cn } from "../../../lib/utils";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../ui/alert";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import {
  bumpMatterBots,
  isMatterBotConflict,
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
  readonly base: string;
  readonly draft: string;
}

/** The bot's memory files: a source list beside a plain-text editor that saves against the version it read. */
export function MatterBotMemory({
  config,
  bot,
  initialFile,
}: {
  config: MatterApiConfig;
  initialFile?: string | undefined;
  bot: MatterBotWithActivity;
}) {
  const gt = useGT();
  const m = useMessages();
  const revision = useMatterBotsRevision();
  const files = useMatterBotsQuery(`${bot.id}:${revision}`, () =>
    matterBotsApi.memoryFiles(config, bot.id),
  );
  const list = files.data ?? [];
  const [picked, setPicked] = useState<string | null>(initialFile ?? null);
  const path = picked ?? list.find((file) => file.path === "MEMORY.md")?.path ?? list[0]?.path;
  const [reloads, setReloads] = useState(0);
  // An edit is kept per path; until there is one, the file shows as the host last read it.
  const [edit, setEdit] = useState<Doc | null>(null);
  const read = useMatterBotsQuery(
    path && !(edit?.path === path && edit.sha === null) ? `${bot.id}:${path}:${reloads}` : null,
    () => matterBotsApi.readMemory(config, bot.id, path!),
  );
  const doc: Doc | null =
    edit?.path === path
      ? edit
      : path && read.data && read.data.file.path === path
        ? { path, sha: read.data.file.sha256, base: read.data.content, draft: read.data.content }
        : null;
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const dirty = doc !== null && doc.draft !== doc.base;

  const confirmDiscard = async () => {
    if (!dirty) return true;
    const message = gt`Discard your changes to ${{ path: doc.path }}?`;
    return (
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message)
    );
  };
  const open = async (next: string) => {
    if (next === path || !(await confirmDiscard())) return;
    setEdit(null);
    setConflict(false);
    setPicked(next);
  };
  const reload = () => {
    setEdit(null);
    setConflict(false);
    setReloads((count) => count + 1);
  };
  const save = async (expectedSha256?: string | null) => {
    if (!doc || saving) return;
    setSaving(true);
    try {
      const file = await matterBotsApi.writeMemory(config, bot.id, {
        path: doc.path,
        content: doc.draft,
        expectedSha256: expectedSha256 === undefined ? doc.sha : expectedSha256,
      });
      setEdit({ ...doc, sha: file.sha256, base: doc.draft });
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
  const overwrite = async () => {
    if (!doc) return;
    try {
      const latest = await matterBotsApi.readMemory(config, bot.id, doc.path);
      await save(latest.file.sha256);
    } catch {
      // Deleted since: it saves as a new file.
      await save(null);
    }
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
            base: "",
            draft: `# ${next.split("/")[1]!.replace(/\.md$/, "")}\n\n`,
          },
    );
  };
  const opening = read.loading;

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
        <div className="mbp-files-head flex items-center justify-between">
          <span>
            <T>Files</T>
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`New memory file`}
            onClick={() => setCreating(creating === null ? "" : null)}
          >
            <PlusIcon />
          </Button>
        </div>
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
        {creating !== null ? (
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
                {saving
                  ? gt`Saving…`
                  : doc.sha === null
                    ? gt`New file`
                    : dirty
                      ? gt`Edited`
                      : gt`Saved`}
              </span>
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
            </header>
            {conflict ? (
              // chat-banner-lane gives it the timeline banners' native anatomy (matter/native-chatheader.css).
              <div className="mbp-conflict chat-banner-lane">
                <Alert variant="warning">
                  <TriangleAlertIcon />
                  <AlertTitle>
                    <T>This file changed while you were editing</T>
                  </AlertTitle>
                  <AlertDescription>
                    <T>The bot or another window saved it first. Your draft is kept.</T>
                  </AlertDescription>
                  <AlertAction>
                    <Button size="xs" variant="outline" onClick={reload}>
                      <T>Load theirs</T>
                    </Button>
                    <Button size="xs" onClick={() => void overwrite()}>
                      <T>Keep mine</T>
                    </Button>
                  </AlertAction>
                </Alert>
              </div>
            ) : null}
            <textarea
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
            ) : read.error ? (
              matterBotErrorMessage(read.error)
            ) : (
              <T>No memory files yet.</T>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
