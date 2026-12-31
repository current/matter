import { celebrateBot } from "./matterBotAvatarDriver";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { hostedFailureText, shareLinkHost } from "@t3tools/client-runtime/matter/share-hosting";
import { AuthAccessWriteScope } from "@t3tools/contracts/auth";
import type { MatterArtifactLinkHost } from "@t3tools/contracts/matterArtifactLinks";
import type {
  MatterBotArtifact,
  MatterBotArtifactDetail,
} from "@t3tools/contracts/matterBotArtifacts";
import { isPrivateArtifactShareOrigin } from "@t3tools/shared/matterArtifactLinks";
import { useLocation, useMatch, useRouter } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  Link2Icon,
  PrinterIcon,
  ShareIcon,
  UnlinkIcon,
} from "lucide-react";
import {
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";

import { matterApiConfigFor, type MatterApiConfig } from "../../../addons/matterApi";
import { writeTextToClipboard } from "../../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../../hooks/useSettings";
import { useOwnerWindow } from "../../../lib/ownerWindow";
import {
  readPrimaryEnvironmentId,
  usePrimaryEnvironmentId,
  useEnvironment,
} from "../../../state/environments";
import { formatDateTimeTimestamp } from "../../../timestampFormat";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { Button } from "../../ui/button";
import { CopyArtifactLink, SlugField } from "../../artifacts/ArtifactLinkFields";
import { artifactSlug, artifactLink } from "../../artifacts/artifactLinks";
import {
  HostedStorageNote,
  hostedPreview,
  ShareHostField,
  ShareSignIn,
  SignInButton,
} from "../../artifacts/ShareHost.matter";
import { ShareNeedsAddress } from "../../artifacts/ShareNeedsAddress.matter";
import { useEnvironmentScopeDenied } from "../../../state/session";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { Spinner } from "../../ui/spinner";
import { artifactPdfTarget, downloadArtifactPdf } from "./matterArtifactPdf";
import {
  artifactErrorCode,
  artifactShareOrigin,
  isArtifactApiError,
  isArtifactDetail,
  matterBotArtifactsApi,
} from "./matterBotArtifactsApi";
import { isMatterBotConflict, useMatterBotsQuery } from "./matterBotsApi";
import { botDayHost, currentBotDayHost } from "./useBotDayHosts";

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
  const suffix = { doc: ".md", html: ".html", react: ".jsx", ui: ".json" }[kind];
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

const noHost = Atom.make(null);

type ExportProps = Pick<ShareProps, "botId" | "current" | "revision" | "config"> & {
  requestRef: RefObject<AbortController | null>;
};

function usePdfExport({ botId, current, revision, config, requestRef }: ExportProps) {
  const router = useRouter();
  const registry = useContext(RegistryContext);
  const primary = usePrimaryEnvironmentId();
  const href = useLocation({ select: (location) => location.href });
  const route = useMatch({
    from: "/_chat/bots/matter/$botId",
    shouldThrow: false,
    select: ({ params, search }) =>
      params.botId === botId &&
      !search.invalidHost &&
      (search.tab === undefined || search.tab === "files") &&
      (search.topic === undefined || search.topic.startsWith("matter-topic-"))
        ? search
        : null,
  });
  const target = artifactPdfTarget(botId, current, revision);
  const path = target?.path;
  const id = path && route ? (route.environmentId ?? primary) : null;
  const access = useAtomValue(id ? botDayHost(id) : noHost);
  const host = access && matterApiConfigFor(access.prepared) === config ? access : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retire the private response when the host, session, chat or saved revision changes
  useLayoutEffect(() => {
    if (!host || !path) return;
    const cancel = () => requestRef.current?.abort();
    const unsubscribe = router.history.subscribe(cancel);
    return () => {
      unsubscribe();
      cancel();
    };
  }, [router, requestRef, host, path]);
  if (!host || !target) return null;
  const isCurrent = () =>
    router.state.location.href === href &&
    (route?.environmentId ?? readPrimaryEnvironmentId()) === host.environmentId &&
    currentBotDayHost(registry, host) &&
    matterApiConfigFor(host.prepared) === config;
  return async () => {
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      await downloadArtifactPdf(config, target, controller.signal, isCurrent);
    } catch (error) {
      if (!controller.signal.aborted && isCurrent()) throw error;
    }
  };
}

function DocumentExport(props: ExportProps) {
  const { revision } = props;
  const gt = useGT();
  const view = useOwnerWindow();
  const pdf = usePdfExport(props);
  const [pending, setPending] = useState<"docx" | "print" | "pdf" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const exportRevision = async (format: "docx" | "print" | "pdf") => {
    if (pending) return;
    setPending(format);
    setError(null);
    try {
      if (format === "pdf") await pdf?.();
      else await exportDocument(format, view, revision);
    } catch {
      setError(
        format === "print"
          ? gt`Couldn’t open the print dialog.`
          : format === "pdf"
            ? gt`PDF export failed. Try again or download a DOCX file.`
            : gt`Couldn’t export the document. Try again.`,
      );
    }
    setPending(null);
  };
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <p className="font-medium text-foreground">{gt`Export saved version ${{ version: revision.version }}`}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="compact"
          variant="outline"
          disabled={pending !== null}
          onClick={() => void exportRevision("docx")}
        >
          <DownloadIcon />
          <T>Download DOCX</T>
        </Button>
        {pdf ? (
          <Button
            size="compact"
            variant="outline"
            disabled={pending !== null}
            onClick={() => void exportRevision("pdf")}
          >
            {pending === "pdf" ? <Spinner /> : <DownloadIcon />}
            <T>Download PDF</T>
          </Button>
        ) : null}
        {typeof view.print === "function" ? (
          <Button
            size="compact"
            variant="ghost"
            disabled={pending !== null}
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

function SendCopy({ source, hasDraft }: Pick<ShareProps, "source" | "hasDraft">) {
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
      {hasDraft ? (
        <p className="w-full font-medium text-foreground">
          <T>Unsaved draft</T>
        </p>
      ) : null}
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
  hasDraft: boolean;
  blocked: string | null;
  disabled: boolean;
  onConflict: (error: unknown) => void;
}

function LinkSharing({ config, botId, current, blocked, onConflict }: ShareProps) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [reload, setReload] = useState(0);
  const status = useMatterBotsQuery(
    JSON.stringify([current.id, current.version, reload]),
    (signal) => matterBotArtifactsApi.shareStatus(config, botId, current.id, signal),
  );
  const [url, setUrl] = useState<string | null>(null);
  const primary = usePrimaryEnvironmentId();
  const route = useMatch({ from: "/_chat/bots/matter/$botId", shouldThrow: false });
  const hostId = route?.search.environmentId ?? primary;
  const environment = useEnvironment(hostId);
  const host = useAtomValue(hostId ? botDayHost(hostId) : noHost);
  const bound = host && matterApiConfigFor(host.prepared) === config;
  const domain = bound ? (environment?.serverConfig?.settings.customShareDomain ?? null) : null;
  const lacksAccess = useEnvironmentScopeDenied(hostId, AuthAccessWriteScope);
  const [draft, setDraft] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState(false);
  const [denied, setDenied] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const detailsId = useId();
  const share = status.data?.share;
  const canFollowLatest = status.data?.canFollowLatest === true;
  const [picked, setPicked] = useState<MatterArtifactLinkHost | null>(null);
  const hosting = status.data?.hosting;
  const ownOrigin = domain ?? artifactShareOrigin(config.baseUrl);
  const linkHost = shareLinkHost(hosting, picked, share, ownOrigin);
  const hosted = linkHost === "matter" ? hosting : undefined;
  const needsSignIn = hosted?.signedIn === false;
  const origin = hosted?.origin ?? ownOrigin;
  const value = draft ?? share?.slug ?? "";
  const slug = artifactSlug(value);
  const activeUrl = share?.hosted
    ? (share.url ?? null)
    : share?.slug && ownOrigin
      ? artifactLink(ownOrigin, domain, share.slug)
      : url;
  const mayShare = !blocked && !denied && !(bound && lacksAccess);
  const canCreate = origin && !needsSignIn && mayShare;
  // Edits to a link already on the page host need the account too.
  const canUpdate = mayShare && (share?.hosted ? hosting?.signedIn !== false : ownOrigin !== null);
  const signedIn = () => setReload((n) => n + 1);
  const change = async (action: "create" | "refresh" | "stop") => {
    if (pending) return;
    if (action === "create" && (share || canFollowLatest) && !confirming) {
      setConfirming(true);
      return;
    }
    if ((action === "create" && !canCreate) || (action === "refresh" && !canUpdate)) return;
    setPending(true);
    setMessage(null);
    setConflict(false);
    if (action !== "refresh") setUrl(null);
    try {
      if (action === "refresh") {
        await matterBotArtifactsApi.refreshShare(config, botId, current);
        setReload((n) => n + 1);
      } else if (action === "stop") {
        await matterBotArtifactsApi.stopSharing(config, botId, current.id);
        setDraft(null);
        status.setData({ share: null, canFollowLatest, hosting });
      } else {
        const created = await matterBotArtifactsApi.createShare(
          config,
          botId,
          current,
          canFollowLatest,
          slug ?? undefined,
          domain,
          hosted?.origin ?? null,
        );
        status.setData({ share: created.share, canFollowLatest, hosting });
        setDraft(null);
        setUrl(created.url);
        celebrateBot(botId);
      }
    } catch (cause) {
      if (isMatterBotConflict(cause) && slug && action === "create") {
        setConflict(true);
        setPending(false);
        return;
      }
      if (isMatterBotConflict(cause)) onConflict(cause);
      else if (action !== "stop" && isArtifactApiError(cause) && cause.status === 403) {
        setDenied(true);
      } else {
        setMessage(
          artifactErrorCode(cause) === "disabled"
            ? gt`Link sharing is disabled.`
            : (hostedFailureText(artifactErrorCode(cause), action === "stop" ? "end" : action, m) ??
                gt`Couldn’t update sharing. Check the link status and try again.`),
        );
      }
      setReload((n) => n + 1);
    }
    setConfirming(false);
    setPending(false);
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
            {share.version < current.version
              ? gt`Version ${{ older: share.version }} → Version ${{ newer: current.version }}`
              : share.followLatest
                ? gt`Current link · Includes future edits`
                : gt`Current link · Version ${{ version: share.version }} only`}
          </p>
          <time
            dateTime={share.expiresAt}
          >{gt`Expires ${{ date: formatDateTimeTimestamp(share.expiresAt, timestampFormat) }}`}</time>
        </div>
      ) : null}
      {hosting && mayShare && (!share || confirming) ? (
        <ShareHostField
          hosting={hosting}
          ownOrigin={ownOrigin}
          value={linkHost}
          disabled={pending}
          onChange={(next) => {
            setPicked(next);
            setConflict(false);
          }}
        />
      ) : null}
      {!hosting && !origin ? (
        <ShareNeedsAddress environmentId={hostId} />
      ) : denied || (bound && lacksAccess) ? (
        <p role="alert">
          <T>You don’t have permission to create links on this host.</T>
        </p>
      ) : blocked ? (
        <p>{blocked}</p>
      ) : activeUrl && !confirming ? (
        <>
          <CopyArtifactLink key={activeUrl} url={activeUrl} />
          {!share?.slug && !share?.hosted ? (
            <p>
              <T>This is the only time you can copy this link.</T>
            </p>
          ) : null}
        </>
      ) : hosted && needsSignIn && (!share || confirming) ? (
        <ShareSignIn origin={hosted.origin} environmentId={hostId} onSignedIn={signedIn} />
      ) : !origin ? (
        <ShareNeedsAddress environmentId={hostId} />
      ) : !share || confirming ? (
        <div className="flex flex-col gap-2">
          <p className="font-medium text-foreground">
            {share
              ? gt`Replace the current link?`
              : confirming
                ? gt`Share future edits?`
                : gt`Version ${{ version: current.version }} · Read-only for 7 days`}
          </p>
          <SlugField
            origin={origin}
            domain={domain}
            value={value}
            onChange={(next) => {
              setDraft(next);
              setConflict(false);
            }}
            disabled={pending}
            conflict={conflict}
            preview={hosted ? hostedPreview(hosted.origin) : undefined}
          />
          <div id={detailsId} role="status" className="flex flex-col gap-1 wrap-anywhere">
            {share && (!slug || slug !== share.slug || !hosted !== !share.hosted) ? (
              <p>
                <T>The old link will stop working.</T>
              </p>
            ) : null}
            {canFollowLatest ? (
              <p>
                {isPrivateArtifactShareOrigin(origin) ? (
                  gt`Only people who can reach ${{ host: new URL(origin).host }} can open this link. They see every version as it’s saved, including edits by bots and routines. Access ends in 7 days or when you stop sharing.`
                ) : (
                  <T>
                    Anyone with the link sees every version as it’s saved, including edits by bots
                    and routines. Access ends in 7 days or when you stop sharing.
                  </T>
                )}
              </p>
            ) : share ? (
              <p>{gt`Anyone with the new link can view only version ${{ version: current.version }} for 7 days.`}</p>
            ) : (
              <p>{gt`Anyone with the link can view this version if they can reach ${{ host: new URL(origin).host }}. Later edits stay private.`}</p>
            )}
            {hosted ? <HostedStorageNote origin={hosted.origin} /> : null}
          </div>
        </div>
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
              onClick={() => {
                setDraft(null);
                setConflict(false);
                setConfirming(false);
              }}
            >
              <T>Cancel</T>
            </Button>
          ) : null}
          {!canUpdate && mayShare && share?.hosted && share.version < current.version && hostId ? (
            <SignInButton environmentId={hostId} onSignedIn={signedIn} />
          ) : null}
          {canUpdate && !confirming && share && share.version < current.version ? (
            <Button size="compact" disabled={pending} onClick={() => void change("refresh")}>
              {gt`Update link`}
            </Button>
          ) : null}
          {canCreate || (hosting && mayShare && share && !confirming) ? (
            <Button
              size="compact"
              disabled={pending || slug === null || conflict}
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

function ShareSections(props: ShareProps & { requestRef: ExportProps["requestRef"] }) {
  return (
    <>
      <LinkSharing key={artifactShareOrigin(props.config.baseUrl)} {...props} />
      <SendCopy source={props.source} hasDraft={props.hasDraft} />
      {props.revision.kind === "doc" ? <DocumentExport {...props} /> : null}
    </>
  );
}

function SharePopover({
  requestRef,
  trigger,
  onOpen,
  children,
}: {
  requestRef: ExportProps["requestRef"];
  trigger: ReactElement;
  onOpen?: () => void;
  children: ReactNode;
}) {
  return (
    <Popover
      onOpenChange={(open) => {
        if (open) onOpen?.();
        else requestRef.current?.abort();
      }}
    >
      <PopoverTrigger render={trigger} />
      <PopoverPopup align="end" width="md" touchBackdrop>
        <div className="flex flex-col gap-3 text-xs leading-relaxed text-muted-foreground">
          <div className="text-foreground">
            <PopoverTitle>
              <T>Share artifact</T>
            </PopoverTitle>
          </div>
          {children}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function MatterBotArtifactShare(props: ShareProps) {
  const gt = useGT();
  const requestRef = useRef<AbortController | null>(null);
  return (
    <SharePopover
      requestRef={requestRef}
      trigger={
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={props.disabled}
          aria-label={gt`Share artifact`}
          title={gt`Share artifact`}
        >
          <ShareIcon />
        </Button>
      }
    >
      <ShareSections {...props} requestRef={requestRef} />
    </SharePopover>
  );
}

/** Share on an artifact's card in the chat. It reads the saved version once opened. */
export function MatterBotArtifactCardShare({
  config,
  botId,
  item,
  onChanged,
}: Pick<ShareProps, "config" | "botId"> & { item: MatterBotArtifact; onChanged: () => void }) {
  const gt = useGT();
  const requestRef = useRef<AbortController | null>(null);
  const [opened, setOpened] = useState(false);
  const detail = useMatterBotsQuery(
    opened ? JSON.stringify([item.id, item.version]) : null,
    async (signal) => {
      const { artifact } = await matterBotArtifactsApi.detail(config, botId, item.id, signal);
      if (!isArtifactDetail(artifact)) throw new SyntaxError("Unexpected artifact");
      return artifact;
    },
  );
  return (
    <SharePopover
      requestRef={requestRef}
      onOpen={() => setOpened(true)}
      trigger={
        <Button size="sm" variant="outline" aria-label={gt`Share artifact`}>
          <ShareIcon />
          {gt`Share`}
        </Button>
      }
    >
      {detail.data ? (
        <ShareSections
          config={config}
          botId={botId}
          current={detail.data}
          revision={detail.data}
          source={detail.data}
          hasDraft={false}
          blocked={null}
          disabled={false}
          onConflict={onChanged}
          requestRef={requestRef}
        />
      ) : detail.error ? (
        <p role="alert">{gt`Couldn’t load artifact.`}</p>
      ) : (
        <Spinner />
      )}
    </SharePopover>
  );
}
