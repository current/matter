import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterArtifactLinkHost } from "@t3tools/contracts/matterArtifactLinks";
import type {
  MatterChatArtifact,
  MatterChatArtifactShare,
} from "@t3tools/contracts/matterChatArtifacts";
import { hostedFailureText, shareLinkHost } from "@t3tools/client-runtime/matter/share-hosting";
import {
  artifactShareOrigin,
  isPrivateArtifactShareOrigin,
} from "@t3tools/shared/matterArtifactLinks";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, DownloadIcon, Link2Icon, ShareIcon, UnlinkIcon } from "lucide-react";
import { useState } from "react";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { artifactFile } from "../bots/matter/MatterBotArtifactShare";
import { artifactErrorCode, isArtifactApiError } from "../bots/matter/matterBotArtifactsApi";
import { useClientSettings } from "../../hooks/useSettings";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { useMatterBotsQuery } from "../bots/matter/matterBotsApi";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { downloadBlob } from "../matterDesign/lib/downloadBlob";
import { Button } from "../ui/button";
import {
  HostedStorageNote,
  hostedPreview,
  ShareHostField,
  ShareSignIn,
  SignInButton,
} from "./ShareHost.matter";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { CopyArtifactLink, SlugField } from "./ArtifactLinkFields";
import { artifactSlug } from "./artifactLinks";
import type { ChatArtifactsApi } from "./chatArtifactsApi";
import { ShareNeedsAddress } from "./ShareNeedsAddress.matter";

interface Props {
  api: ChatArtifactsApi;
  environmentId: EnvironmentId | null;
  item: MatterChatArtifact;
  domain: string | null;
  canShare: boolean;
}

export function ChatArtifactShare(props: Props & { card?: boolean; content?: string | undefined }) {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size={props.card ? "sm" : "compact"}
            variant="outline"
            aria-label={gt`Share artifact`}
            title={gt`Share artifact`}
          />
        }
      >
        <ShareIcon />
        {gt`Share`}
      </PopoverTrigger>
      <PopoverPopup width="md" align="end" touchBackdrop>
        <div className="grid gap-3 text-xs leading-relaxed text-muted-foreground">
          <div className="text-foreground">
            <PopoverTitle>{gt`Share artifact`}</PopoverTitle>
          </div>
          <LinkForm
            key={JSON.stringify([props.item.id, props.item.version, props.domain, props.canShare])}
            {...props}
          />
          <SendCopy api={props.api} item={props.item} content={props.content} />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function SendCopy({
  api,
  item,
  content,
}: Pick<Props, "api" | "item"> & { content: string | undefined }) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = async (deliver: (text: string) => Promise<void> | void) => {
    setFailed(false);
    try {
      await deliver(
        content ?? (await api.read(item.id, AbortSignal.timeout(30_000), item.version)).content,
      );
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-t pt-3">
      <p className="w-full font-medium text-foreground">{gt`Send a copy`}</p>
      <Button
        size="compact"
        variant="outline"
        onClick={() =>
          void send((text) => {
            const file = artifactFile({ ...item, content: text });
            downloadBlob(file, file.name);
          })
        }
      >
        <DownloadIcon />
        {gt`Download`}
      </Button>
      <Button
        size="compact"
        variant="ghost"
        onClick={() => void send(async (text) => setCopied(await writeTextToClipboard(text)))}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
        {copied ? gt`Copied` : item.kind === "doc" ? gt`Copy Markdown` : gt`Copy source`}
      </Button>
      {failed ? (
        <p role="alert" className="w-full text-destructive-foreground">
          {gt`Couldn’t prepare a copy. Try again.`}
        </p>
      ) : null}
    </div>
  );
}

/** The server builds a link from the address it was asked at, which a proxy can hide from it. */
function shareUrl(share: MatterChatArtifactShare, origin: string | null) {
  if (share.hosted) return share.url;
  if (!share.slug && !share.token) return null;
  if (artifactShareOrigin(share.url)) return share.url;
  const { pathname, search } = new URL(share.fallbackUrl, "http://localhost");
  return origin ? origin + pathname + search : null;
}

function LinkForm({ api, environmentId, item, domain, canShare }: Props) {
  const gt = useGT();
  const m = useMessages();
  const format = useClientSettings((settings) => settings.timestampFormat);
  const [reload, setReload] = useState(0);
  const status = useMatterBotsQuery(canShare ? String(reload) : null, (signal) =>
    api.status(item.id, signal),
  );
  const [draft, setDraft] = useState<string | null>(null);
  const [expiry, setExpiry] = useState("7");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [issued, setIssued] = useState<MatterChatArtifactShare | null>(null);
  const [picked, setPicked] = useState<MatterArtifactLinkHost | null>(null);
  const share = status.data?.share;
  const hosting = status.data?.hosting;
  const created = share && !share.slug && !share.hosted && share === issued;
  const hostOrigin = artifactShareOrigin(api.config.baseUrl);
  const ownOrigin = (domain && artifactShareOrigin(domain)) || hostOrigin;
  const linkHost = shareLinkHost(hosting, picked, share, ownOrigin);
  const hosted = linkHost === "matter" ? hosting : undefined;
  const origin = hosted?.origin ?? ownOrigin;
  const needsSignIn = hosted?.signedIn === false;
  // Edits to a link already on the page host need the account too.
  const canUpdate = share?.hosted ? hosting?.signedIn !== false : ownOrigin !== null;
  const url = share ? shareUrl(share, hostOrigin) : null;
  const value = draft ?? share?.slug ?? "";
  const slug = artifactSlug(value);
  const change = async (action: "create" | "refresh" | "revoke") => {
    setPending(true);
    setError(null);
    try {
      if (action === "refresh") {
        await api.refreshShare(item.id, item.version);
        setReload((previous) => previous + 1);
      } else if (action === "revoke") {
        await api.revoke(item.id);
        status.setData({ ...status.data, share: null });
      } else {
        const next = await api.share(item.id, {
          expectedVersion: item.version,
          followLatest: true,
          expiresInDays: expiry === "never" ? null : Number(expiry),
          ...(slug ? { slug } : {}),
          ...(hosted ? { host: "matter" as const } : {}),
        });
        status.setData({ ...status.data, share: next });
        setIssued(next);
      }
      setDraft(null);
      setConflict(false);
    } catch (cause) {
      if (action === "create" && isArtifactApiError(cause) && cause.status === 409 && slug)
        setConflict(true);
      else
        setError(
          hostedFailureText(artifactErrorCode(cause), action === "revoke" ? "end" : action, m) ??
            gt`Couldn’t update sharing. Check the link status and try again.`,
        );
    }
    setPending(false);
  };
  if (status.loading) return <Spinner />;
  if (status.error)
    return (
      <>
        <p role="alert">{gt`Link sharing is unavailable on this host.`}</p>
        <Button size="compact" onClick={() => setReload(reload + 1)}>{gt`Retry`}</Button>
      </>
    );
  return (
    <>
      {!canShare ? (
        <p>{gt`You don’t have permission to create links on this host.`}</p>
      ) : share && draft === null ? (
        <>
          <div>
            <p className="font-medium text-foreground">
              {share.version < item.version
                ? gt`Version ${{ older: share.version }} → Version ${{ newer: item.version }}`
                : share.followLatest
                  ? gt`Current link · Includes future edits`
                  : gt`Current link · Version ${{ version: share.version }} only`}
            </p>
            {share.expiresAt
              ? gt`Expires ${{ date: formatDateTimeTimestamp(share.expiresAt, format) }}`
              : gt`Never expires`}
          </div>
          {url ? (
            <>
              <CopyArtifactLink key={url} url={url} />
              {created ? <p>{gt`This is the only time you can copy this link.`}</p> : null}
            </>
          ) : ownOrigin && !share.slug && !share.token ? (
            <p>{gt`Matter doesn’t keep a copy of this link. To share it again, replace it.`}</p>
          ) : (
            <ShareNeedsAddress environmentId={environmentId} />
          )}
        </>
      ) : (
        <>
          {hosting ? (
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
          {hosted && needsSignIn ? (
            <ShareSignIn
              origin={hosted.origin}
              environmentId={environmentId}
              onSignedIn={() => setReload((previous) => previous + 1)}
            />
          ) : !origin ? (
            <ShareNeedsAddress environmentId={environmentId} />
          ) : (
            <>
              <p>
                {isPrivateArtifactShareOrigin(origin)
                  ? gt`Only people who can reach ${{ host: new URL(origin).host }} can open this link. It includes future edits until it expires or you revoke it.`
                  : gt`Anyone with the link can view this artifact and future edits until the link expires or you revoke it.`}
              </p>
              {hosted ? <HostedStorageNote origin={hosted.origin} /> : null}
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
              <div className="flex flex-wrap items-center justify-between gap-2 text-foreground">
                <span className="font-medium">{gt`Expires`}</span>
                <MatterSegmented
                  label={gt`Expires`}
                  value={expiry}
                  onChange={(next) => {
                    if (!pending) setExpiry(next);
                  }}
                  options={[
                    { value: "1", label: gt`24h` },
                    { value: "7", label: gt`7d` },
                    { value: "30", label: gt`30d` },
                    { value: "never", label: gt`Never` },
                  ]}
                />
              </div>
              {share && (!slug || slug !== share.slug || !hosted !== !share.hosted) ? (
                <p>{gt`The old link will stop working.`}</p>
              ) : null}
            </>
          )}
        </>
      )}
      {error ? (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {canShare && (share || (origin && !needsSignIn)) ? (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          {share && draft === null ? (
            <>
              {share.version < item.version && !canUpdate && share.hosted && environmentId ? (
                <SignInButton
                  environmentId={environmentId}
                  onSignedIn={() => setReload((previous) => previous + 1)}
                />
              ) : null}
              {canUpdate && share.version < item.version ? (
                <Button size="compact" disabled={pending} onClick={() => void change("refresh")}>
                  {gt`Update link`}
                </Button>
              ) : null}
              {origin || hosting ? (
                <Button
                  size="compact"
                  variant="outline"
                  disabled={pending}
                  onClick={() => setDraft(value)}
                >{gt`Replace link`}</Button>
              ) : null}
              <Button
                size="compact"
                variant="ghost-destructive"
                disabled={pending}
                onClick={() => void change("revoke")}
              >
                <UnlinkIcon />
                {gt`Revoke link`}
              </Button>
            </>
          ) : (
            <>
              {share ? (
                <Button
                  size="compact"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setDraft(null);
                    setConflict(false);
                  }}
                >{gt`Cancel`}</Button>
              ) : null}
              {origin && !needsSignIn ? (
                <Button
                  size="compact"
                  disabled={pending || slug === null || conflict}
                  onClick={() => void change("create")}
                >
                  <Link2Icon />
                  {share ? gt`Confirm replacement` : gt`Create link`}
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
