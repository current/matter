import { useAtomValue } from "@effect/atom-react";
import {
  hostedSignInNote,
  hostedStorageNote,
  sharedItemText,
} from "@t3tools/client-runtime/matter/share-hosting";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import type { MatterArtifactLinkHost } from "@t3tools/contracts/matterArtifactLinks";
import {
  MATTER_ARTIFACT_SHARES_PATH,
  MatterArtifactSharedList,
  type MatterArtifactSharedItem,
} from "@t3tools/contracts/matterChatArtifacts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { useFormattingLocale } from "../../../../i18n/formattingLocale";
import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { serverEnvironment } from "../../../../state/server";
import { useEnvironmentScope } from "../../../../state/session";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { matterBotsRequest } from "../api/matterBots";
import { hostedErrorText, ShareHostRow, ShareSignInRow } from "../bots/ShareHostRows";
import { useBotRequest } from "../bots/useBotRequest";
import { MRow, MSection } from "../ui/MList";
import { MatterColors } from "../ui/tokens";

const decodeList = Schema.decodeUnknownPromise(MatterArtifactSharedList);

/** Where new artifact links open, and everything shared now. Hidden on a host too old to say. */
export function SharedLinksSection({
  environmentId,
  connected,
}: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const writable = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "artifact link host",
    reportFailure: true,
  });
  const [pending, setPending] = useState<string | null>(null);
  const list = useBotRequest(
    async () =>
      decodeList(
        await matterBotsRequest<unknown>(environmentId, {
          method: "GET",
          path: MATTER_ARTIFACT_SHARES_PATH,
        }),
      ),
    connected && canRead && canOperate,
    JSON.stringify([environmentId, config?.settings.customShareDomain ?? null]),
  );
  if (!list.value || !config) return null;
  const { shares, hosting, incomplete } = list.value;

  const pick = async (matterArtifactLinkHost: MatterArtifactLinkHost) => {
    setPending("host");
    const result = await updateSettings({
      environmentId,
      input: { patch: { matterArtifactLinkHost } },
    });
    setPending(null);
    if (result._tag === "Failure")
      Dialog.alert(gt`Could not save settings`, gt`Check your connection and try again.`);
    list.reload();
  };
  const failStop = (error: unknown) =>
    Dialog.alert(
      gt`Couldn’t Stop Sharing`,
      hostedErrorText(error, "end", m) ?? gt`Check your connection and try again.`,
    );
  const stop = async (item: MatterArtifactSharedItem | null) => {
    setPending(item?.key ?? "all");
    const query = item ? `key=${encodeURIComponent(item.key)}` : "all=true";
    try {
      await matterBotsRequest<unknown>(environmentId, {
        method: "DELETE",
        path: `${MATTER_ARTIFACT_SHARES_PATH}?${query}`,
        timeoutMs: 60_000,
      });
    } catch (error) {
      failStop(error);
    }
    setPending(null);
    list.reload();
  };
  const confirmStop = (item: MatterArtifactSharedItem | null) =>
    Dialog.confirm({
      title: item ? gt`Stop Sharing “${{ title: item.title }}”?` : gt`Stop Sharing Everything?`,
      message: item
        ? gt`Its link stops working for everyone.`
        : gt`Every link in this list stops working for everyone.`,
      confirmText: gt`Stop Sharing`,
      destructive: true,
      onConfirm: () => void stop(item),
    });
  const manage = (item: MatterArtifactSharedItem) => {
    const { url } = item;
    Dialog.alert(item.title, sharedItemText(item, m, locale), [
      ...(url ? [{ text: gt`Copy Link`, onPress: () => copyTextWithHaptic(url) }] : []),
      {
        text: gt`Stop Sharing`,
        style: "destructive" as const,
        onPress: () => confirmStop(item),
      },
      { text: gt`Cancel`, style: "cancel" as const },
    ]);
  };

  return (
    <>
      {hosting ? (
        <MSection
          captionInk={MatterColors.secondaryInk}
          footer={
            hosting.preferred === "computer"
              ? gt`Links work while this computer is on and can be reached.`
              : hosting.signedIn
                ? hostedStorageNote(m)
                : [hostedSignInNote(hosting.origin, m), hostedStorageNote(m)].join(" ")
          }
        >
          <ShareHostRow
            title={gt`New Links Open From`}
            hosting={hosting}
            value={hosting.preferred}
            disabled={
              !connected ||
              !writable ||
              pending !== null ||
              isManagedSettingPath(config.managedPolicy, "matterArtifactLinkHost")
            }
            onSelect={(host) => void pick(host)}
          />
          {hosting.preferred === "matter" && !hosting.signedIn ? (
            <ShareSignInRow environmentId={environmentId} onSignedIn={list.reload} />
          ) : null}
        </MSection>
      ) : null}
      <MSection
        header={gt`Shared Now`}
        captionInk={MatterColors.secondaryInk}
        footer={
          incomplete
            ? gt`Matter’s servers didn’t answer, so links made on other computers may be missing.`
            : shares.length
              ? gt`Artifacts anyone with the link can open.`
              : undefined
        }
      >
        {shares.length ? (
          shares.map((item) => (
            <MRow
              key={item.key}
              title={item.title}
              subtitle={sharedItemText(item, m, locale)}
              detailColor="secondaryInk"
              disabled={pending !== null}
              accessory={pending === item.key ? "spinner" : "chevron"}
              onPress={() => manage(item)}
            />
          ))
        ) : (
          <MRow title={gt`No artifact is shared.`} />
        )}
        {shares.length > 1 ? (
          <MRow
            destructive
            title={gt`Stop Sharing All`}
            disabled={pending !== null}
            accessory={pending === "all" ? "spinner" : "none"}
            onPress={() => confirmStop(null)}
          />
        ) : null}
      </MSection>
    </>
  );
}
