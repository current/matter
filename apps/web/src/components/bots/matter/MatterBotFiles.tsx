/* oxlint-disable shadcn/no-unknown-classes -- mk-row comes from matter/kit.css. */
import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { useGT, useMessages } from "gt-react";
import {
  AppWindowIcon,
  ChevronRightIcon,
  CodeXmlIcon,
  FilesIcon,
  FileTextIcon,
  FolderInputIcon,
  LayoutDashboardIcon,
  MessageSquareIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { use, useRef, useState } from "react";

import { useClientSettings } from "../../../hooks/useSettings";
import { useRenderedAppearance } from "../../../hooks/useTheme";
import { useFormattingLocale } from "../../../i18n/I18nProvider";
import {
  useProject,
  useQuietThreadProjection,
  useThreadError,
  useThreadHistory,
  useThreadStatus,
  useTimelineVisibleTurnItems,
} from "../../../state/entities";
import { useFilesystemReadAccess } from "../../../state/filesystem";
import { useEnvironmentScope } from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { formatDayAwareTimestamp, formatDateTimeTimestamp } from "../../../timestampFormat";
import { PierreEntryIcon } from "../../chat/PierreEntryIcon";
import { AttachmentFilePreview } from "../../files/AttachmentFilePreview";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { Button } from "../../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { Spinner } from "../../ui/spinner";
import { ArtifactChatContext } from "./MatterArtifactTurnCards";
import { MatterCopyToDocuments } from "./MatterCopyToDocuments";
import { documentSource } from "./matterBotDocuments.logic";
import { useBotDocuments, type BotDocuments } from "./useBotDocuments";
import {
  botFileFormat,
  matchesBotFileFilter,
  matterBotArtifactFiles,
  matterBotFiles,
  type BotFileSource,
  type BotFileType,
  type MatterBotArtifactFile,
  type MatterBotFile,
} from "./matterBotFiles.logic";

type FilesProps = {
  threadRef: ScopedThreadRef;
  botId: string;
  onReveal: (messageId: MessageId) => void;
};

export function MatterBotFiles(props: FilesProps) {
  const { threadRef } = props;
  const gt = useGT();
  const canRead = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationReadScope);
  return canRead ? (
    <ThreadFiles key={scopedThreadKey(threadRef)} {...props} />
  ) : (
    <Empty role="status">
      <EmptyTitle>{gt`Chat status unavailable`}</EmptyTitle>
    </Empty>
  );
}

function ThreadFiles({ threadRef, botId, onReveal }: FilesProps) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, threadId } = threadRef;
  const projection = useQuietThreadProjection(threadRef)?.projection;
  const rows = useTimelineVisibleTurnItems(threadRef);
  const status = useThreadStatus(threadRef);
  const error = useThreadError(threadRef);
  const project = useProject(
    projection ? scopeProjectRef(environmentId, projection.thread.projectId) : null,
  );
  const cwd = projection?.thread.worktreePath ?? project?.workspaceRoot;
  const access = useFilesystemReadAccess(environmentId, messages);
  const documents = useBotDocuments(threadRef);
  const history = useThreadHistory(threadRef);
  const loadEarlier = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    reportFailure: false,
  });
  const gap = history.gaps?.at(-1);
  const fold = rows.findLast(
    ({ item, visibility, sourceThreadId }) =>
      visibility === "local" &&
      sourceThreadId === threadId &&
      item.threadId === threadId &&
      item.deferredWork,
  );
  const hasEarlier = history.hasMoreHistory || !!gap || !!fold;
  const [load, setLoad] = useState<"idle" | "loading" | "failed">("idle");
  const loading = load === "loading" || history.loading;
  const failed = load === "failed" || !!history.error;
  const loadMore = async () => {
    setLoad("loading");
    const result = await loadEarlier({
      environmentId,
      input: {
        threadId,
        ...(gap
          ? { gapSeamItemId: gap.seamItemId }
          : !history.hasMoreHistory && fold
            ? { workAnchorId: fold.sourceItemId }
            : {}),
      },
    });
    setLoad(result._tag === "Failure" || result.value._tag === "error" ? "failed" : "idle");
  };
  const artifacts = use(ArtifactChatContext);
  const revisions = matterBotArtifactFiles(threadRef, botId, rows, artifacts?.cards);
  const files = matterBotFiles(threadRef, rows, cwd, projection?.checkpointScopes ?? []);
  // Keep the signed preview stable while new timeline items arrive.
  const [file, select] = useState<MatterBotFile | null>(null);
  if (file && !files.some((entry) => entry.key === file.key)) select(null);
  const hasHostFiles = files.some((entry) => "resource" in entry.asset);
  const kind = file && filePreviewKind(file);
  const sources = {
    upload: gt`Uploaded file`,
    routine: gt`Routine input`,
    attachment: gt`From bot`,
    created: gt`Created by bot`,
    changed: gt`Workspace change`,
    linked: gt`Linked by bot`,
  };
  if (status === "deleted" || (!projection && error)) {
    return (
      <Empty role="status">
        <EmptyHeader>
          <EmptyTitle>
            {status === "deleted"
              ? gt`This bot's chat is no longer there.`
              : gt`Could not sync messages`}
          </EmptyTitle>
          {error && <EmptyDescription>{error}</EmptyDescription>}
        </EmptyHeader>
      </Empty>
    );
  }
  if (!projection) {
    return (
      <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Loading files…`}>
        <Spinner />
      </div>
    );
  }
  return (
    <div
      data-matter-bot-files=""
      className="@container mx-auto flex min-h-0 w-full min-w-0 max-w-3xl flex-1 flex-col overflow-y-auto"
    >
      {status !== "live" || error ? (
        <p role="status" className="px-4 pt-2 text-xs text-muted-foreground">
          {error ? gt`Could not sync messages` : gt`Syncing messages...`}
        </p>
      ) : null}
      {hasHostFiles && !access.canReadFiles && !access.isPending ? (
        <p role="status" className="px-4 pt-2 text-xs text-muted-foreground">
          {access.error ?? gt`This connection cannot read host files.`}
        </p>
      ) : null}
      <FileList
        files={files}
        revisions={revisions}
        onReveal={onReveal}
        sources={sources}
        documents={documents}
        canReadFiles={access.canReadFiles}
        onOpen={select}
        hasEarlier={hasEarlier}
      />
      {hasEarlier ? (
        <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-3">
          {failed && (
            <span role="status" className="text-xs text-muted-foreground">
              {gt`Could not load earlier activity.`}
            </span>
          )}
          <Button size="sm" variant="outline" disabled={loading} onClick={loadMore}>
            {loading ? gt`Loading…` : failed ? gt`Retry` : gt`Load earlier activity`}
          </Button>
        </div>
      ) : null}
      {file && (access.canReadFiles || "attachmentId" in file.asset) ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) select(null);
          }}
        >
          <DialogPopup
            className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
            showCloseButton={false}
          >
            <DialogTitle className="sr-only">{file.name}</DialogTitle>
            <AttachmentFilePreview
              key={file.key}
              name={file.name}
              sizeBytes={file.sizeBytes}
              mimeType={file.mimeType}
              origin={sources[file.source]}
              asset={file.asset}
              sourceOnly={kind === "markdown" || kind === "html"}
              onClose={() => select(null)}
            />
          </DialogPopup>
        </Dialog>
      ) : null}
    </div>
  );
}

const icons = {
  doc: <FileTextIcon className="size-5" />,
  html: <CodeXmlIcon className="size-5" />,
  react: <AppWindowIcon className="size-5" />,
  ui: <LayoutDashboardIcon className="size-5" />,
};
const formats = {
  doc: "md markdown",
  html: "html",
  react: "react jsx",
  ui: "ui json interactive dashboard",
};

function FileList({
  files,
  revisions,
  onReveal,
  sources,
  documents,
  canReadFiles,
  onOpen,
  hasEarlier,
}: {
  files: readonly MatterBotFile[];
  revisions: readonly MatterBotArtifactFile[];
  onReveal: FilesProps["onReveal"];
  sources: Record<MatterBotFile["source"], string>;
  documents: BotDocuments | null;
  canReadFiles: boolean;
  onOpen: (file: MatterBotFile) => void;
  hasEarlier: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const artifacts = use(ArtifactChatContext);
  const theme = useRenderedAppearance();
  const locale = useFormattingLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [copyKey, setCopyKey] = useState<string | null>(null);
  const copyFile = copyKey ? files.find((file) => file.key === copyKey) : null;
  if (
    copyKey &&
    (!copyFile || !documents || !documentSource(copyFile, documents.thread, canReadFiles))
  )
    setCopyKey(null);
  const [limit, setLimit] = useState(50);
  const [source, setSource] = useState<BotFileSource>("all");
  const [filter, setFilter] = useState<BotFileType | "all">("all");
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const clear = () => {
    setQuery("");
    field.current?.focus();
  };
  const entries = revisions.length
    ? [...files, ...revisions].sort((a, b) => b.at.localeCompare(a.at))
    : files;
  const mixed =
    entries.some((file) => file.source === "upload") &&
    entries.some((file) => file.source !== "upload");
  const labels = {
    doc: gt`Document`,
    html: gt`HTML page`,
    react: gt`React app`,
    ui: gt`Interactive UI`,
  };
  const types = new Set(files.map(botFileFormat));
  const options: { value: BotFileType | "all"; label: string }[] = [
    { value: "all", label: mixed ? gt`All types` : gt`All` },
  ];
  for (const kind of ["doc", "ui", "html", "react"] as const) {
    if (revisions.some((entry) => entry.artifact.kind === kind))
      options.push({ value: kind, label: labels[kind] });
  }
  const other = gt({ context: "file type" })`Other`;
  for (const type of [...types].sort()) {
    options.push({ value: `file:${type}`, label: type || other });
  }
  const active = options.some((option) => option.value === filter) ? filter : "all";
  const terms = query.trim().normalize("NFC").toLocaleLowerCase(locale).match(/\S+/g);
  const matches = entries.filter((file) => {
    if (!matchesBotFileFilter(file, mixed ? source : "all", active)) return false;
    if (!terms) return true;
    const fields =
      file.source === "artifact"
        ? [file.name, labels[file.artifact.kind], formats[file.artifact.kind], "v" + file.version]
        : [file.name, file.location, sources[file.source], botFileFormat(file) || other];
    const text = fields.join(" ").normalize("NFC").toLocaleLowerCase(locale);
    return terms.every((word) => text.includes(word));
  });
  if (entries.length === 0) {
    return (
      <Empty role="status">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FilesIcon />
          </EmptyMedia>
          <EmptyTitle>{hasEarlier ? gt`No files in recent messages` : gt`No files yet`}</EmptyTitle>
          <EmptyDescription>{gt`Files you upload and files the bot shares or edits appear here.`}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <>
      {entries.length > 1 || revisions.length || query ? (
        <div className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2">
          <div className="min-w-0 flex-[1_1_12rem]">
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                ref={field}
                type="search"
                size="sm"
                placeholder={revisions.length ? gt`Search by title or type` : gt`Search files`}
                aria-label={gt`Search files`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query) {
                    event.preventDefault();
                    event.stopPropagation();
                    clear();
                  }
                }}
              />
              {query ? (
                <InputGroupAddon align="inline-end">
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Clear search`}
                    onClick={clear}
                  >
                    <XIcon />
                  </Button>
                </InputGroupAddon>
              ) : null}
            </InputGroup>
          </div>
          {mixed && (
            <MatterSegmented<BotFileSource>
              label={gt`File source`}
              value={source}
              options={[
                { value: "all", label: gt`All` },
                { value: "bot", label: gt`Bot` },
                { value: "uploads", label: gt`Uploads` },
              ]}
              onChange={setSource}
            />
          )}
          {types.size > 1 || revisions.length || active !== "all" ? (
            <Select
              items={options}
              value={active}
              onValueChange={(value) => value && setFilter(value)}
            >
              <SelectTrigger size="compact" variant="ghost" aria-label={gt`File type`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup align="end">
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
        </div>
      ) : null}
      {documents?.busy && (
        <div className="flex items-center justify-between gap-2 px-4 py-2">
          <p
            role="status"
            className="text-xs text-muted-foreground"
          >{gt`Another device has control. Copying to Documents is paused.`}</p>
          <Button variant="outline" size="sm" onClick={documents.refresh}>{gt`Refresh`}</Button>
        </div>
      )}
      {copyFile && documents && (
        <MatterCopyToDocuments
          target={documents}
          file={copyFile}
          canReadFiles={canReadFiles}
          onClose={() => setCopyKey(null)}
        />
      )}
      {matches.length === 0 ? (
        <Empty role="status">
          <EmptyHeader>
            <EmptyTitle>{gt`No matching files.`}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul
          aria-label={gt`Files`}
          className="min-h-0 flex-1 divide-y divide-(--mk-line) overflow-y-auto px-2 py-1"
        >
          {matches.slice(0, limit).map((entry) => {
            const revision = entry.source === "artifact";
            return (
              <li key={entry.key} className="flex min-w-0 items-center gap-1">
                <SharedTooltipTrigger
                  variant="path"
                  label={revision ? entry.name : entry.location || entry.name}
                  render={
                    <button
                      type="button"
                      className="mk-row flex w-full min-w-0 items-center gap-2 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
                      aria-haspopup={revision ? undefined : "dialog"}
                      disabled={
                        revision
                          ? !artifacts || artifacts.editing
                          : !canReadFiles && "resource" in entry.asset
                      }
                      onClick={() =>
                        revision
                          ? artifacts?.onOpen(entry.artifact, entry.version, "files")
                          : onOpen(entry)
                      }
                    />
                  }
                >
                  <span aria-hidden className="grid size-7 shrink-0 place-items-center">
                    {revision ? (
                      icons[entry.artifact.kind]
                    ) : (
                      <PierreEntryIcon
                        pathValue={entry.name}
                        kind="file"
                        mimeType={entry.mimeType}
                        theme={theme}
                        className="size-5"
                      />
                    )}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-2">
                    <bdi className="truncate text-sm font-medium">{entry.name}</bdi>
                    <span className="truncate text-xs text-muted-foreground">
                      {revision ? (
                        <>
                          {labels[entry.artifact.kind]} ·{" "}
                          {gt`Version ${{ version: entry.version }}`}
                        </>
                      ) : (
                        <>
                          {sources[entry.source]}
                          {entry.sizeBytes > 0
                            ? " · " + formatAttachmentSize(entry.sizeBytes, messages, locale)
                            : null}
                          {entry.location && entry.location !== entry.name ? (
                            <>
                              {" "}
                              · <bdi>{entry.location}</bdi>
                            </>
                          ) : null}
                        </>
                      )}
                    </span>
                  </span>
                  <time
                    dateTime={entry.at}
                    aria-label={formatDateTimeTimestamp(entry.at, timestampFormat)}
                    className="max-w-1/3 text-end text-xs text-muted-foreground tabular-nums"
                  >
                    {formatDayAwareTimestamp(
                      entry.at,
                      timestampFormat,
                      undefined,
                      undefined,
                      messages,
                    )}
                  </time>
                  <ChevronRightIcon aria-hidden className="hidden size-3.5 @sm:block" />
                </SharedTooltipTrigger>
                {revision ? (
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={gt`Jump to message: ${{ text: entry.name }}`}
                    title={gt`Jump to message`}
                    onClick={() => onReveal(entry.messageId)}
                  >
                    <MessageSquareIcon aria-hidden />
                  </Button>
                ) : (
                  documents &&
                  !documents.busy &&
                  documentSource(entry, documents.thread, canReadFiles) && (
                    <Button
                      size="icon-sm"
                      variant="ghost-muted"
                      aria-haspopup="dialog"
                      aria-label={gt`Copy ${{ name: entry.name }} to Documents`}
                      title={gt`Copy to Documents`}
                      onClick={() => setCopyKey(entry.key)}
                    >
                      <FolderInputIcon aria-hidden />
                    </Button>
                  )
                )}
              </li>
            );
          })}
          {matches.length > limit && (
            <li className="flex justify-center py-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setLimit(limit + 50)}
              >{gt`Show more`}</Button>
            </li>
          )}
        </ul>
      )}
    </>
  );
}
