import type { MatterChatArtifact } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Link2Icon, ShareIcon, UnlinkIcon } from "lucide-react";
import { useState } from "react";
import { isArtifactApiError } from "../bots/matter/matterBotArtifactsApi";
import { useClientSettings } from "../../hooks/useSettings";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { useMatterBotsQuery } from "../bots/matter/matterBotsApi";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { CopyArtifactLink, SlugField } from "./ArtifactLinkFields";
import { artifactSlug } from "./artifactLinks";
import type { ChatArtifactsApi } from "./chatArtifactsApi";

interface Props {
  api: ChatArtifactsApi;
  item: MatterChatArtifact;
  domain: string | null;
  canShare: boolean;
}

export function ChatArtifactShare(props: Props & { compact?: boolean }) {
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
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function LinkForm({ api, item, domain, canShare }: Props) {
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
  const share = status.data?.share;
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
        const created = await api.share(item.id, {
          expectedVersion: item.version,
          followLatest: true,
          expiresInDays: expiry === "never" ? null : Number(expiry),
          ...(slug ? { slug } : {}),
        });
        status.setData({ share: created });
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
          <CopyArtifactLink key={share.url} url={share.url} />
        </>
      ) : (
        <>
          <p>{gt`Anyone with the link can view this artifact and future edits until the link expires or you revoke it.`}</p>
          {item.kind !== "doc" && item.kind !== "ui" ? (
            <p>{gt`Readers see the source code. The app won’t run.`}</p>
          ) : null}
          <SlugField
            origin={api.config.baseUrl}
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
      {canShare ? (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          {share && draft === null ? (
            <>
              {share.version < item.version ? (
                <Button size="compact" disabled={pending} onClick={() => void change("refresh")}>
                  {gt`Update link`}
                </Button>
              ) : null}
              <Button
                size="compact"
                variant="outline"
                disabled={pending}
                onClick={() => setDraft(value)}
              >{gt`Replace link`}</Button>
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
