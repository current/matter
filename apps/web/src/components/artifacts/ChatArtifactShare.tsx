import type {
  EnvironmentId,
  MatterChatArtifact,
  MatterChatArtifactShare,
} from "@t3tools/contracts";
import {
  artifactShareOrigin,
  isPrivateArtifactShareOrigin,
} from "@t3tools/shared/matterArtifactLinks";
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, DownloadIcon, Link2Icon, ShareIcon, UnlinkIcon } from "lucide-react";
import { useState } from "react";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { artifactFile } from "../bots/matter/MatterBotArtifactShare";
import { isArtifactApiError } from "../bots/matter/matterBotArtifactsApi";
import { useClientSettings } from "../../hooks/useSettings";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { useMatterBotsQuery } from "../bots/matter/matterBotsApi";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { downloadBlob } from "../matterDesign/lib/downloadBlob";
import { Button } from "../ui/button";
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

export function ChatArtifactShare(
  props: Props & { compact?: boolean; content?: string | undefined },
) {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size={props.compact ? "icon-sm" : "compact"}
            variant={props.compact ? "ghost-muted" : "outline"}
            aria-label={gt`Share artifact`}
            title={gt`Share artifact`}
          />
        }
      >
        <ShareIcon />
        {props.compact ? null : gt`Share`}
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
  if (!share.slug && !share.token) return null;
  if (artifactShareOrigin(share.url)) return share.url;
  const { pathname, search } = new URL(share.fallbackUrl, "http://localhost");
  return origin ? origin + pathname + search : null;
}

function LinkForm({ api, environmentId, item, domain, canShare }: Props) {
  const gt = useGT();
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
  const share = status.data?.share;
  const created = share && !share.slug && share === issued;
  const hostOrigin = artifactShareOrigin(api.config.baseUrl);
  const origin = (domain && artifactShareOrigin(domain)) || hostOrigin;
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
        status.setData({ share: null });
      } else {
        const next = await api.share(item.id, {
          expectedVersion: item.version,
          followLatest: true,
          expiresInDays: expiry === "never" ? null : Number(expiry),
          ...(slug ? { slug } : {}),
        });
        status.setData({ share: next });
        setIssued(next);
      }
      setDraft(null);
      setConflict(false);
    } catch (cause) {
      if (action === "create" && isArtifactApiError(cause) && cause.status === 409 && slug)
        setConflict(true);
      else setError(gt`Couldn’t update sharing. Check the link status and try again.`);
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
          ) : origin && !share.slug && !share.token ? (
            <p>{gt`Matter doesn’t keep a copy of this link. To share it again, replace it.`}</p>
          ) : (
            <ShareNeedsAddress environmentId={environmentId} />
          )}
        </>
      ) : !origin ? (
        <ShareNeedsAddress environmentId={environmentId} />
      ) : (
        <>
          <p>
            {isPrivateArtifactShareOrigin(origin)
              ? gt`Only people who can reach ${{ host: new URL(origin).host }} can open this link. It includes future edits until it expires or you revoke it.`
              : gt`Anyone with the link can view this artifact and future edits until the link expires or you revoke it.`}
          </p>
          {item.kind !== "doc" && item.kind !== "ui" ? (
            <p>{gt`Readers see the source code. The app won’t run.`}</p>
          ) : null}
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
          {share && (!slug || slug !== share.slug) ? (
            <p>{gt`The old link will stop working.`}</p>
          ) : null}
        </>
      )}
      {error ? (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {canShare && (share || origin) ? (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          {share && draft === null ? (
            <>
              {origin && share.version < item.version ? (
                <Button size="compact" disabled={pending} onClick={() => void change("refresh")}>
                  {gt`Update link`}
                </Button>
              ) : null}
              {origin ? (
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
              <Button
                size="compact"
                disabled={pending || slug === null || conflict}
                onClick={() => void change("create")}
              >
                <Link2Icon />
                {share ? gt`Confirm replacement` : gt`Create link`}
              </Button>
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
