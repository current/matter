import {
  hostedFailureText,
  hostedStorageNote,
  shareHostName,
  sharedItemText,
} from "@t3tools/client-runtime/matter/share-hosting";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_ARTIFACT_SHARES_PATH,
  MatterArtifactSharedList,
  type MatterArtifactSharedItem,
} from "@t3tools/contracts/matterChatArtifacts";
import * as Schema from "effect/Schema";
import { artifactShareOrigin } from "@t3tools/shared/matterArtifactLinks";
import { useGT, useLocale, useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";

import { matterApiRequest, useMatterApiConfig } from "../../addons/matterApi";
import { requestConfirmDialog } from "../../confirmDialog";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import type { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { SignInButton } from "../artifacts/ShareHost.matter";
import { artifactErrorCode } from "../bots/matter/matterBotArtifactsApi";
import { useMatterBotsQuery } from "../bots/matter/matterBotsApi";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const decodeList = Schema.decodeUnknownPromise(MatterArtifactSharedList);

/** Where new artifact links open, and everything shared now. Hidden on a host too old to say. */
export function MatterSharedLinks({
  environmentId,
  domain,
  disabled,
  update,
}: {
  environmentId: EnvironmentId;
  domain: string | null;
  disabled: boolean;
  update: ReturnType<typeof useUpdateEnvironmentSettings>;
}) {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const config = useMatterApiConfig(environmentId);
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useMatterBotsQuery(
    config ? JSON.stringify([environmentId, config.baseUrl, domain, reload]) : null,
    async (signal) =>
      decodeList(await matterApiRequest(config!, MATTER_ARTIFACT_SHARES_PATH, { signal })),
  );
  const refresh = () => setReload((previous) => previous + 1);
  if (!config || !list.data) return null;
  const { shares, hosting, incomplete } = list.data;
  const ownWorks = domain !== null || artifactShareOrigin(config.baseUrl) !== null;
  const preferred = ownWorks ? hosting?.preferred : "matter";
  const stop = async (item: MatterArtifactSharedItem | null) => {
    const confirmed = await (requestConfirmDialog(
      item
        ? gt`Stop sharing “${{ title: item.title }}”? Its link stops working for everyone.`
        : gt`Stop sharing everything in this list? The links stop working for everyone.`,
      { variant: "destructive" },
    ) ?? Promise.resolve(false));
    if (!confirmed) return;
    setPending(item?.key ?? "all");
    setError(null);
    try {
      const query = item ? `key=${encodeURIComponent(item.key)}` : "all=true";
      await matterApiRequest(config, `${MATTER_ARTIFACT_SHARES_PATH}?${query}`, {
        method: "DELETE",
      });
    } catch (cause) {
      setError(
        hostedFailureText(artifactErrorCode(cause), "end", m) ??
          gt`Couldn’t stop sharing. Try again.`,
      );
    }
    setPending(null);
    refresh();
  };
  return (
    <>
      {hosting ? (
        <SettingsRow
          {...searchableSetting("matter-artifact-link-host")}
          description={
            preferred === "matter"
              ? hostedStorageNote(m)
              : gt`Links work while this machine is on and can be reached.`
          }
          control={
            !ownWorks ? (
              <span className="text-sm">{shareHostName(hosting.origin)}</span>
            ) : (
              <MatterSegmented
                label={gt`New links open from`}
                value={hosting.preferred}
                options={[
                  { value: "matter", label: shareHostName(hosting.origin) },
                  { value: "computer", label: gt`Your machine` },
                ]}
                onChange={(matterArtifactLinkHost) => {
                  if (!disabled) update({ matterArtifactLinkHost }, { onSaved: refresh });
                }}
              />
            )
          }
        >
          {preferred === "matter" && !hosting.signedIn ? (
            <div className="flex flex-wrap items-center gap-2 pt-2 pb-2.5 text-xs text-muted-foreground">
              <p>{gt`These links need a Matter account.`}</p>
              <SignInButton environmentId={environmentId} onSignedIn={refresh} />
            </div>
          ) : null}
        </SettingsRow>
      ) : null}
      <SettingsRow
        {...searchableSetting("matter-shared-links")}
        description={
          shares.length ? gt`Artifacts anyone with the link can open.` : gt`No artifact is shared.`
        }
        control={
          shares.length > 1 ? (
            <Button
              size="compact"
              variant="destructive-outline"
              disabled={pending !== null}
              onClick={() => void stop(null)}
            >{gt`Stop all`}</Button>
          ) : null
        }
      >
        {shares.length || incomplete || error ? (
          <div className="grid gap-2 pt-2 pb-2.5">
            {shares.map((item) => (
              <SharedItem
                key={item.key}
                item={item}
                pending={pending !== null}
                onStop={() => void stop(item)}
              />
            ))}
            {incomplete ? (
              <p className="text-xs text-muted-foreground">
                {gt`Matter’s servers didn’t answer, so links made on other machines may be missing.`}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-xs text-destructive-foreground">
                {error}
              </p>
            ) : null}
          </div>
        ) : null}
      </SettingsRow>
    </>
  );
}

function SharedItem({
  item,
  pending,
  onStop,
}: {
  item: MatterArtifactSharedItem;
  pending: boolean;
  onStop: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const [copied, setCopied] = useState(false);
  const { url } = item;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t pt-2">
      <div className="min-w-40 flex-1">
        <p className="truncate text-sm">{item.title}</p>
        <p className="text-xs wrap-anywhere text-muted-foreground">
          {sharedItemText(item, m, locale)}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {url ? (
          <Button
            size="compact"
            variant="outline"
            aria-label={gt`Copy link to ${{ title: item.title }}`}
            onClick={() => void writeTextToClipboard(url).then(setCopied, () => setCopied(false))}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? gt`Copied` : gt`Copy link`}
          </Button>
        ) : null}
        <Button
          size="compact"
          variant="destructive-outline"
          aria-label={gt`Stop sharing ${{ title: item.title }}`}
          disabled={pending}
          onClick={onStop}
        >{gt`Stop sharing`}</Button>
      </div>
    </div>
  );
}
