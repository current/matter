import type { MatterBotArtifact, MatterBotArtifactDetail } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  Link2Icon,
  PrinterIcon,
  ShareIcon,
  UnlinkIcon,
} from "lucide-react";
import { useId, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { writeTextToClipboard } from "../../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../../hooks/useSettings";
import { useOwnerWindow } from "../../../lib/ownerWindow";
import { formatDateTimeTimestamp } from "../../../timestampFormat";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import { Input } from "../../ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { Spinner } from "../../ui/spinner";
import {
  artifactErrorCode,
  artifactShareOrigin,
  isArtifactApiError,
  matterBotArtifactsApi,
} from "./matterBotArtifactsApi";
import { isMatterBotConflict, useMatterBotsQuery } from "./matterBotsApi";

type ArtifactFile = Pick<MatterBotArtifactDetail, "kind" | "title" | "content">;

function artifactName(title: string) {
  return (
    title
      .trim()
      .replace(/[\\/:*?"<>|]/g, "-")
      .replace(/^\.+/, "") || "artifact"
  );
}

export function artifactFile({ kind, title, content }: ArtifactFile) {
  const name = artifactName(title);
  const suffix = { doc: ".md", html: ".html", react: ".jsx" }[kind];
  return new File([content], name.toLowerCase().endsWith(suffix) ? name : name + suffix, {
    type: "text/plain",
  });
}

async function exportDocument(
  format: "docx" | "print",
  view: Window,
  { title, content }: MatterBotArtifactDetail,
) {
  if (format === "docx") {
    const { artifactDocx } = await import("./matterArtifactDocx");
    const name = artifactName(title).replace(/\.(?:md|docx)$/i, "");
    downloadBlob(artifactDocx(content), name + ".docx");
  } else {
    const { printArtifact } = await import("./matterArtifactPrint");
    await printArtifact(view, title, content);
  }
}

function DocumentExport({ revision }: { revision: MatterBotArtifactDetail }) {
  const gt = useGT();
  const view = useOwnerWindow();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exportRevision = async (format: "docx" | "print") => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await exportDocument(format, view, revision);
    } catch {
      setError(
        format === "docx"
          ? gt`Couldn’t export the document. Try again.`
          : gt`Couldn’t open the print dialog.`,
      );
    }
    setPending(false);
  };
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <p className="font-medium text-foreground">{gt`Export saved version ${{ version: revision.version }}`}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="compact"
          variant="outline"
          disabled={pending}
          onClick={() => void exportRevision("docx")}
        >
          <DownloadIcon />
          <T>Download DOCX</T>
        </Button>
        {typeof view.print === "function" ? (
          <Button
            size="compact"
            variant="ghost"
            disabled={pending}
            title={gt`Choose Save as PDF in the print dialog if available.`}
            onClick={() => void exportRevision("print")}
          >
            <PrinterIcon />
            <T>Print…</T>
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function SendCopy({ source }: { source: ArtifactFile }) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  const file = artifactFile(source);
  const native = navigator.canShare?.({ files: [file] });
  const send = async () => {
    setError(false);
    if (!native) {
      downloadBlob(file, file.name);
      return;
    }
    try {
      await navigator.share({ files: [file], title: source.title });
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) setError(true);
    }
  };
  const copy = async () => {
    setError(false);
    try {
      setCopied(await writeTextToClipboard(source.content));
    } catch {
      setError(true);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-t pt-3">
      <Button size="compact" variant="outline" onClick={() => void send()}>
        {native ? <ShareIcon /> : <DownloadIcon />}
        {native ? gt`Share file…` : gt`Download file`}
      </Button>
      <Button size="compact" variant="ghost" disabled={!source.content} onClick={() => void copy()}>
        {copied ? <CheckIcon /> : <CopyIcon />}
        {copied ? gt`Copied` : source.kind === "doc" ? gt`Copy Markdown` : gt`Copy source`}
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          <T>Couldn’t send a copy. Try exporting the file.</T>
        </p>
      ) : null}
    </div>
  );
}

interface ShareProps {
  config: MatterApiConfig;
  botId: string;
  current: MatterBotArtifact;
  revision: MatterBotArtifactDetail;
  source: ArtifactFile;
  blocked: string | null;
  disabled: boolean;
  onConflict: (error: unknown) => void;
}

function LinkSharing({ config, botId, current, blocked, onConflict }: ShareProps) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [reload, setReload] = useState(0);
  const status = useMatterBotsQuery(String(reload), (signal) =>
    matterBotArtifactsApi.shareStatus(config, botId, current.id, signal),
  );
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const [denied, setDenied] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [includeEdits, setIncludeEdits] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const detailsId = useId();
  const share = status.data?.share;
  const canFollowLatest = status.data?.canFollowLatest === true;
  const followLatest = canFollowLatest && includeEdits;
  const origin = artifactShareOrigin(config.baseUrl);
  const canCreate = origin && !blocked && !denied;
  const change = async (action: "create" | "stop") => {
    if (pending || (action === "create" && !canCreate)) return;
    if (action === "create" && (share || followLatest) && !confirming) {
      if (share) setIncludeEdits(false);
      setConfirming(true);
      return;
    }
    setPending(true);
    setMessage(null);
    setCopied(false);
    setUrl(null);
    try {
      if (action === "stop") {
        await matterBotArtifactsApi.stopSharing(config, botId, current.id);
        status.setData({ share: null, canFollowLatest });
      } else {
        const created = await matterBotArtifactsApi.createShare(
          config,
          botId,
          current,
          followLatest,
        );
        status.setData({ share: created.share, canFollowLatest });
        setUrl(created.url);
      }
      setIncludeEdits(false);
    } catch (cause) {
      if (isMatterBotConflict(cause)) onConflict(cause);
      else if (action === "create" && isArtifactApiError(cause) && cause.status === 403) {
        setDenied(true);
      } else {
        setMessage(
          artifactErrorCode(cause) === "disabled"
            ? gt`Link sharing is disabled.`
            : gt`Couldn’t update sharing. Check the link status and try again.`,
        );
      }
      setReload((n) => n + 1);
    }
    setConfirming(false);
    setPending(false);
  };
  const copyLink = async () => {
    if (!url) return;
    setMessage(null);
    try {
      setCopied(await writeTextToClipboard(url));
    } catch {
      setMessage(gt`Select the link and copy it manually.`);
    }
  };

  if (status.loading) return <Spinner />;
  if (status.error) {
    return (
      <div className="flex items-center justify-between gap-3">
        <p role="status">
          {artifactErrorCode(status.error) === "disabled"
            ? gt`Link sharing is disabled.`
            : gt`Link sharing is unavailable on this host.`}
        </p>
        <Button size="xs" variant="outline" onClick={() => setReload((n) => n + 1)}>
          <T>Retry</T>
        </Button>
      </div>
    );
  }

  return (
    <>
      {share ? (
        <div className="flex flex-col gap-1" role="status">
          <p className="font-medium text-foreground">
            {share.followLatest
              ? gt`Current link · Includes future edits`
              : gt`Current link · Version ${{ version: share.version }} only`}
          </p>
          <time
            dateTime={share.expiresAt}
          >{gt`Expires ${{ date: formatDateTimeTimestamp(share.expiresAt, timestampFormat) }}`}</time>
        </div>
      ) : null}
      {!origin ? (
        <p>
          <T>This address only works on this device. Send a copy instead.</T>
        </p>
      ) : denied ? (
        <p role="alert">
          <T>You don’t have permission to create links on this host.</T>
        </p>
      ) : blocked ? (
        <p>{blocked}</p>
      ) : url ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Input
              size="compact"
              aria-label={gt`Read-only link`}
              readOnly
              value={url}
              onFocus={(event) => event.target.select()}
            />
            <Button size="compact" onClick={() => void copyLink()}>
              {copied ? <CheckIcon /> : <CopyIcon />}
              {copied ? gt`Copied` : gt`Copy link`}
            </Button>
          </div>
          <p>
            <T>This is the only time you can copy this link.</T>
          </p>
        </div>
      ) : !share || confirming ? (
        <div className="flex flex-col gap-2">
          <p className="font-medium text-foreground">
            {share
              ? gt`Replace the current link?`
              : confirming
                ? gt`Share future edits?`
                : gt`Version ${{ version: current.version }} · Read-only for 7 days`}
          </p>
          {canFollowLatest && (share || !confirming) ? (
            <label className="flex items-center gap-2 text-foreground">
              <Checkbox
                checked={includeEdits}
                disabled={pending}
                onCheckedChange={setIncludeEdits}
                aria-describedby={detailsId}
              />
              <T>Include future edits</T>
            </label>
          ) : null}
          <div id={detailsId} role="status" className="flex flex-col gap-1 wrap-anywhere">
            {share ? (
              <p>
                <T>The old link will stop working.</T>
              </p>
            ) : null}
            {followLatest ? (
              <p>
                <T>
                  Anyone with the link sees every version as it’s saved, including edits by bots and
                  routines. Access ends in 7 days or when you stop sharing.
                </T>
              </p>
            ) : share ? (
              <p>{gt`Anyone with the new link can view only version ${{ version: current.version }} for 7 days.`}</p>
            ) : (
              <p>{gt`Anyone with the link can view this version if they can reach ${{ host: new URL(origin).host }}. Later edits stay private.`}</p>
            )}
          </div>
        </div>
      ) : null}
      {current.kind !== "doc" && (share || canCreate) ? (
        <p>
          <T>Readers see the source code. The app won’t run.</T>
        </p>
      ) : null}
      {message ? (
        <p className="text-destructive-foreground" role="alert">
          {message}
        </p>
      ) : null}
      {share || canCreate ? (
        <div className="flex flex-wrap items-center gap-2">
          {confirming ? (
            <Button
              size="compact"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              <T>Cancel</T>
            </Button>
          ) : null}
          {canCreate && !url ? (
            <Button
              size="compact"
              disabled={pending}
              aria-describedby={confirming ? detailsId : undefined}
              onClick={() => void change("create")}
            >
              <Link2Icon />
              {confirming
                ? share
                  ? gt`Confirm replacement`
                  : gt`Share future edits`
                : share
                  ? gt`Replace link`
                  : gt`Create link`}
            </Button>
          ) : null}
          {share && !confirming ? (
            <Button
              size="compact"
              variant="ghost-destructive"
              disabled={pending}
              onClick={() => void change("stop")}
            >
              <UnlinkIcon />
              <T>Stop sharing</T>
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export function MatterBotArtifactShare(props: ShareProps) {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={props.disabled}
            aria-label={gt`Share artifact`}
            title={gt`Share artifact`}
          />
        }
      >
        <ShareIcon />
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" touchBackdrop>
        <div className="flex flex-col gap-3 text-xs leading-relaxed text-muted-foreground">
          <div className="text-foreground">
            <PopoverTitle>
              <T>Share artifact</T>
            </PopoverTitle>
          </div>
          <LinkSharing key={artifactShareOrigin(props.config.baseUrl)} {...props} />
          <SendCopy source={props.source} />
          {props.revision.kind === "doc" ? <DocumentExport revision={props.revision} /> : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
