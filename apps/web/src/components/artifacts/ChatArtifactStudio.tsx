import type {
  MatterChatArtifact,
  MatterChatArtifactDetail,
} from "@t3tools/contracts/matterChatArtifacts";
import { artifactPdfName } from "@t3tools/shared/matterArtifactFile";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { artifactSourceView } from "@t3tools/shared/matterArtifactMedia";
import { useGT } from "gt-react";
import { ChevronLeftIcon, DownloadIcon, Trash2Icon, XIcon } from "lucide-react";
import {
  lazy,
  Suspense,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { isArtifactApiError } from "../bots/matter/matterBotArtifactsApi";
import { requestConfirmDialog } from "../../confirmDialog";
import { useClientSettings } from "../../hooks/useSettings";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import { ArtifactChanges } from "../bots/matter/MatterArtifactComparison";
import { MatterArtifactPreview } from "../bots/matter/MatterArtifactPreview";
import { downloadArtifactPdf } from "../bots/matter/matterArtifactPdf";
import { useMatterBotsQuery } from "../bots/matter/matterBotsApi";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { ChatArtifactShare } from "./ChatArtifactShare";
import type { ArtifactWorkspace } from "./ChatArtifacts";

interface Props {
  canLeave: RefObject<(() => Promise<boolean>) | null>;
  workspace: ArtifactWorkspace;
  items: readonly MatterChatArtifact[];
  id: string | null;
  open: (id: string | null) => void;
  close: () => void;
  refresh: () => void;
}
const markdown = { inert: true };
const JsonRenderArtifactView = lazy(() =>
  import("./JsonRenderArtifactView").then((module) => ({ default: module.JsonRenderArtifactView })),
);

export default function ChatArtifactStudio({
  canLeave,
  workspace,
  items,
  id,
  open,
  close,
  refresh,
}: Props) {
  const gt = useGT();
  const { api } = workspace;
  const [reload, setReload] = useState(0);
  const meta = items.find((item) => item.id === id);
  const detail = useMatterBotsQuery(
    id ? JSON.stringify([id, meta?.version, reload]) : null,
    (signal) => api.read(id!, signal),
  );
  const [trash, setTrash] = useState(false);
  const deleted = useMatterBotsQuery(trash ? String(reload) : null, (signal) =>
    api.list(signal, true),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"preview" | "edit" | "history">("preview");
  const [draft, setDraft] = useState<MatterChatArtifactDetail | null>(null);
  const [conflict, setConflict] = useState<MatterChatArtifactDetail | null>(null);
  // The version whose preview is running. A newer one waits until the user opens it.
  const [running, setRunning] = useState<MatterChatArtifactDetail | null>(null);
  const [sourceView] = useState(artifactSourceView);
  const latest = detail.data;
  const current = running ?? latest;
  const confirmDiscard = async () => {
    if (!draft || (draft.title === current?.title && draft.content === current.content))
      return true;
    const message = gt`Discard your unsaved changes?`;
    return await (requestConfirmDialog(message, {
      variant: "destructive",
      confirmLabel: gt`Discard`,
    }) ?? window.confirm(message));
  };
  useImperativeHandle(canLeave, () => confirmDiscard);
  const rows = trash ? deleted.data : items;
  const update = async (action: () => Promise<void>) => {
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(
        isArtifactApiError(cause) && cause.status === 409
          ? gt`The artifact changed. Reload and try again.`
          : gt`Something went wrong. Try again.`,
      );
    }
    setPending(false);
  };
  const save = () =>
    update(async () => {
      if (!draft) return;
      try {
        const saved = await api.save(draft.id, {
          title: draft.title.trim(),
          content: draft.content,
          expectedVersion: conflict?.version ?? draft.version,
        });
        detail.setData(saved);
        setDraft(null);
        setConflict(null);
        setMode("preview");
        refresh();
      } catch (cause) {
        if (!(isArtifactApiError(cause) && cause.status === 409)) throw cause;
        const latest = await api.read(draft.id, AbortSignal.timeout(30000));
        detail.setData(latest);
        setConflict(latest);
        refresh();
      }
    });
  const remove = (item: MatterChatArtifact) =>
    update(async () => {
      const message = gt`Move “${{ title: item.title }}” to Trash? Shared links will be revoked. You can restore all versions from Trash.`;
      if (
        !(await (requestConfirmDialog(message, {
          variant: "destructive",
          confirmLabel: gt`Move to Trash`,
        }) ?? window.confirm(message)))
      )
        return;
      await api.trash(item);
      refresh();
      open(null);
    });
  return (
    <>
      <div className="flex min-h-(--workspace-topbar-height) shrink-0 items-center gap-1 border-b px-3 py-2">
        {id ? (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            disabled={pending}
            aria-label={gt`Artifacts`}
            onClick={() => open(null)}
          >
            <ChevronLeftIcon />
          </Button>
        ) : null}
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">
          {id ? (current?.title ?? meta?.title) : gt`Artifacts`}
        </h2>
        {current && !draft && mode === "preview" ? (
          <>
            {current.canExportPdf ? (
              <PdfButton key={current.version} workspace={workspace} item={current} />
            ) : null}
            <Button
              variant="ghost-muted"
              size="icon-sm"
              title={gt`Move to Trash`}
              aria-label={gt`Move to Trash`}
              disabled={pending}
              onClick={() => void remove(latest ?? current)}
            >
              <Trash2Icon />
            </Button>
            <ChatArtifactShare
              {...workspace}
              item={latest ?? current}
              content={(latest ?? current).content}
            />
          </>
        ) : null}
        <Button
          variant="ghost-muted"
          size="icon-sm"
          disabled={pending}
          aria-label={gt`Close`}
          onClick={async () => {
            if (await confirmDiscard()) close();
          }}
        >
          <XIcon />
        </Button>
      </div>
      {error ? (
        <p role="alert" className="px-4 pt-2 text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {detail.error || (trash && deleted.error) ? (
        <div className="flex items-center justify-between p-4 text-sm">
          <p role="alert">{gt`Couldn’t load artifact.`}</p>
          <Button size="compact" onClick={() => setReload(reload + 1)}>{gt`Retry`}</Button>
        </div>
      ) : null}
      {!id ? (
        <div className="flex min-h-0 flex-col gap-3 overflow-auto p-4">
          <div>
            <MatterSegmented
              label={gt`Artifacts`}
              value={trash ? "trash" : "active"}
              onChange={(value) => setTrash(value === "trash")}
              options={[
                { value: "active", label: gt`Artifacts` },
                { value: "trash", label: gt`Trash` },
              ]}
            />
          </div>
          {deleted.loading ? (
            <Spinner />
          ) : rows?.length ? (
            rows.map((item) => (
              <div key={item.id} className="flex items-center gap-2 border-b pb-2">
                <button
                  type="button"
                  disabled={trash}
                  className="min-w-0 flex-1 truncate text-start text-sm enabled:hover:underline"
                  onClick={() => open(item.id)}
                >
                  {item.title}
                </button>
                <span className="text-xs text-muted-foreground">{gt`Version ${{ version: item.version }}`}</span>
                {trash ? (
                  <Button
                    size="compact"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      void update(async () => {
                        await api.restore(item.id);
                        refresh();
                        open(item.id);
                      })
                    }
                  >{gt`Restore`}</Button>
                ) : null}
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">
              {trash ? gt`Trash is empty` : gt`No artifacts yet`}
            </p>
          )}
        </div>
      ) : !current ? (
        detail.loading ? (
          <Spinner />
        ) : null
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-4 py-2">
            {draft ? (
              <>
                <Button
                  size="compact"
                  variant="ghost"
                  disabled={pending}
                  onClick={async () => {
                    if (!(await confirmDiscard())) return;
                    setDraft(null);
                    setConflict(null);
                    setError(null);
                    setMode("preview");
                  }}
                >{gt`Cancel`}</Button>
                <Button
                  size="compact"
                  disabled={
                    pending ||
                    !draft.title.trim() ||
                    (draft.title.trim() === current.title && draft.content === current.content)
                  }
                  onClick={() => void save()}
                >
                  {conflict ? gt`Replace with my draft` : gt`Save version`}
                </Button>
              </>
            ) : (
              <>
                <MatterSegmented
                  label={gt`View`}
                  value={mode}
                  options={[
                    { value: "preview", label: gt`Preview` },
                    { value: "edit", label: gt`Edit` },
                    { value: "history", label: gt`History` },
                  ]}
                  onChange={(next) => {
                    setRunning(null);
                    if (next === "edit") setDraft(latest);
                    setMode(next);
                  }}
                />
                <span className="text-xs text-muted-foreground">{gt`Version ${{ version: current.version }}`}</span>
              </>
            )}
          </div>
          {draft ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
              <Input
                aria-label={gt`Title`}
                maxLength={160}
                disabled={pending}
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
              <textarea
                aria-label={gt`Source`}
                disabled={pending}
                className="min-h-40 flex-1 resize-none rounded-lg border bg-transparent p-3 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                value={sourceView.show(draft.content)}
                onChange={(e) => setDraft({ ...draft, content: sourceView.edited(e.target.value) })}
              />
              {conflict ? (
                <>
                  <p
                    role="alert"
                    className="text-sm font-medium"
                  >{gt`A newer version was saved. Review your draft before replacing it.`}</p>
                  <ArtifactChanges before={conflict} after={draft} draft />
                </>
              ) : null}
            </div>
          ) : mode === "history" ? (
            <History key={current.version} workspace={workspace} item={current} />
          ) : current.kind === "doc" ? (
            <article
              data-matter-artifact-content=""
              className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto px-6 py-5 select-text"
            >
              <ChatMarkdown
                text={current.content}
                cwd={undefined}
                parseRawHtml={false}
                extensions={markdown}
                className="mx-auto max-w-prose"
              />
            </article>
          ) : current.kind === "ui" ? (
            <Suspense
              fallback={
                <div className="grid flex-1 place-items-center">
                  <Spinner />
                </div>
              }
            >
              <JsonRenderArtifactView content={current.content} />
            </Suspense>
          ) : (
            <MatterArtifactPreview
              kind={current.kind}
              content={current.content}
              id={current.id}
              chat={
                workspace.environmentId
                  ? { threadRef: scopeThreadRef(workspace.environmentId, current.threadId) }
                  : undefined
              }
              onHold={(hold) => setRunning(hold ? current : null)}
              newer={
                running && latest && latest.version > running.version
                  ? {
                      version: latest.version,
                      content: latest.content,
                      onOpen: () => setRunning(latest),
                    }
                  : undefined
              }
            />
          )}
        </>
      )}
    </>
  );
}

function History({
  workspace,
  item,
}: {
  workspace: ArtifactWorkspace;
  item: MatterChatArtifactDetail;
}) {
  const gt = useGT();
  const format = useClientSettings((settings) => settings.timestampFormat);
  const versions = useMatterBotsQuery(item.id, (signal) => workspace.api.versions(item.id, signal));
  const [version, setVersion] = useState<number | null>(null);
  const prior = useMatterBotsQuery(version ? String(version) : null, (signal) =>
    workspace.api.read(item.id, signal, version!),
  );
  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-auto p-4">
      {versions.loading || prior.loading ? (
        <Spinner />
      ) : versions.error || prior.error ? (
        <p role="alert">{gt`Couldn’t load artifact.`}</p>
      ) : version && prior.data ? (
        <>
          <div className="flex items-center gap-2">
            <Button size="compact" variant="outline" onClick={() => setVersion(null)}>
              <ChevronLeftIcon />
              {gt`History`}
            </Button>
            <span className="text-sm">
              {gt`Version ${{ version }}`} → {item.version}
            </span>
            {prior.data.canExportPdf ? <PdfButton workspace={workspace} item={prior.data} /> : null}
          </div>
          <ArtifactChanges before={prior.data} after={item} />
        </>
      ) : (
        versions.data?.map((row) => (
          <div key={row.version} className="flex items-center gap-3 border-b pb-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {gt`Version ${{ version: row.version }}`} · {row.title}
              </p>
              <p className="text-xs text-muted-foreground">
                {formatDateTimeTimestamp(row.updatedAt, format)}
              </p>
            </div>
            {row.version < item.version ? (
              <Button
                size="compact"
                variant="outline"
                onClick={() => setVersion(row.version)}
              >{gt`Compare`}</Button>
            ) : null}
          </div>
        ))
      )}
    </div>
  );
}

function PdfButton({
  workspace,
  item,
}: {
  workspace: ArtifactWorkspace;
  item: MatterChatArtifactDetail;
}) {
  const gt = useGT();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const { api } = workspace;
  const path = api.pdfPath(item.id, item.version);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel a private download when leaving its host or saved revision
  useLayoutEffect(() => () => request.current?.abort(), []);
  const download = async () => {
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setFailed(false);
    try {
      await downloadArtifactPdf(
        api.config,
        { path, filename: artifactPdfName(item) },
        controller.signal,
        () => !controller.signal.aborted,
      );
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
    setPending(false);
  };
  return (
    <>
      {failed ? (
        <span
          role="alert"
          className="text-xs text-destructive-foreground"
        >{gt`Download failed`}</span>
      ) : null}
      <Button
        variant="ghost-muted"
        size="icon-sm"
        title={gt`Download PDF`}
        aria-label={gt`Download PDF`}
        disabled={pending}
        onClick={() => void download()}
      >
        <DownloadIcon />
      </Button>
    </>
  );
}
