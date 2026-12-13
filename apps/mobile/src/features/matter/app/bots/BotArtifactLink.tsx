import { usePreventRemove } from "@react-navigation/native";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { ActivityIndicator, Share } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { useEnvironmentScope, usePreparedConnection } from "../../../../state/session";
import { artifactShareOrigin } from "../api/artifactSharing";
import { botArtifacts, isArtifactsUnavailable } from "../api/matterBotArtifacts";
import { isMatterBotsRequestError } from "../api/matterBots";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors } from "../ui/tokens";
import type { ArtifactStackParams } from "./BotArtifactsSheet";
import { describeBotError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

export function BotArtifactLink() {
  const gt = useGT();
  const navigation = useMatterNavigation<ArtifactStackParams>();
  const {
    params: { owner, id, title, version },
  } = useMatterRoute<ArtifactStackParams, "ArtifactLink">();
  const { environmentId } = owner;
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const grant = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const connection = usePreparedConnection(environmentId);
  const origin =
    connection._tag === "Some" ? artifactShareOrigin(connection.value.httpBaseUrl) : null;
  const [generation, setGeneration] = useState(0);
  const status = useBotRequest(
    () => botArtifacts.shareStatus(owner, id),
    operate,
    JSON.stringify([environmentId, owner.botId, id, origin, generation]),
  );
  // The server keeps only a hash. The newly issued URL lives just until this page closes.
  const [issued, setIssued] = useState<Awaited<ReturnType<typeof botArtifacts.createShare>> | null>(
    null,
  );
  const [includeEdits, setIncludeEdits] = useState(false);
  const [busy, setBusy] = useState<"create" | "revoke" | null>(null);
  const pending = useRef(false);
  usePreventRemove(busy !== null, () => {});

  const active = status.value?.share;
  const followLatest = status.value?.canFollowLatest === true && includeEdits;
  const shareLink = async (url: string) => {
    try {
      await Share.share({ url });
    } catch {
      Dialog.alert(
        gt`Couldn’t Share the Link`,
        gt`The link is active. Try sharing it again or revoke it.`,
      );
    }
  };
  const update = async (action: "create" | "revoke") => {
    if (pending.current || !operate || !status.value) return;
    if (action === "create" && (!origin || !grant || !read)) return;
    pending.current = true;
    setBusy(action);
    try {
      if (action === "create") {
        const result = await botArtifacts.createShare(owner, id, version, origin, followLatest);
        setIssued(result);
        successHaptic();
        if (navigation.isFocused()) void shareLink(result.url);
      } else {
        await botArtifacts.revokeShare(owner, id);
        setIssued(null);
        successHaptic();
      }
    } catch (error) {
      setIssued(null);
      errorHaptic();
      Dialog.alert(
        action === "create" ? gt`Couldn’t Create the Link` : gt`Couldn’t Revoke the Link`,
        isMatterBotsRequestError(error) && error.status === 409
          ? gt`This file has changed. Reopen it from Artifacts to share the latest version.`
          : action === "create" && isArtifactsUnavailable(error)
            ? gt`The computer didn’t confirm the link settings. Check the active link before sharing.`
            : describeBotError(error, gt),
      );
    }
    setIncludeEdits(false);
    setGeneration((value) => value + 1);
    pending.current = false;
    setBusy(null);
  };

  const error = status.error;
  const disabled = isMatterBotsRequestError(error) && error.code === "disabled";
  const unsupported =
    isArtifactsUnavailable(error) ||
    (isMatterBotsRequestError(error) && (error.status === 404 || error.status === 405));
  if (!operate || error !== null || !status.value) {
    return (
      <MGroupedScreen>
        {operate && error === null ? (
          <ActivityIndicator style={{ marginTop: 64 }} />
        ) : (
          <MEmptyState
            page
            symbol="link"
            title={gt`Links Unavailable`}
            description={
              !operate
                ? gt`This device can’t manage links on this computer.`
                : disabled
                  ? gt`Link sharing is disabled on this computer.`
                  : unsupported
                    ? gt`Update Matter on the bot’s computer to share links. You can still share a file or text.`
                    : describeBotError(error, gt)
            }
          >
            {operate ? (
              <MButton
                title={gt`Try Again`}
                size="small"
                variant="tinted"
                onPress={status.reload}
              />
            ) : null}
          </MEmptyState>
        )}
      </MGroupedScreen>
    );
  }

  const canCreate = grant && read && origin !== null;
  const availableLink =
    issued &&
    active &&
    issued.expiresAt === active.expiresAt &&
    issued.followLatest === active.followLatest &&
    (issued.followLatest ? active.version >= issued.version : active.version === issued.version) &&
    canCreate &&
    artifactShareOrigin(issued.url) === origin
      ? issued.url
      : null;
  const createLabel = active ? gt`Replace Link` : gt`Create Link`;
  const availability =
    !grant || !read
      ? gt`This device can’t grant access to a file. You can still share a copy.`
      : !origin
        ? gt`Other devices can’t use this address. Connect to a network address they can reach, or share a copy.`
        : followLatest
          ? gt`Anyone with the link who can reach ${{ origin }} can read version ${{ version }} and every new version as it’s saved, including edits by bots and routines. Access ends in 7 days or when you revoke the link.`
          : gt`Anyone with the link who can reach ${{ origin }} can read version ${{ version }} for 7 days. This link won’t include later edits.`;
  return (
    <MGroupedScreen>
      {active ? (
        <MSection
          header={gt`Active Link`}
          captionInk={MatterColors.secondaryInk}
          footer={
            availableLink
              ? gt`You can share this link again until you leave this screen.`
              : canCreate
                ? gt`Matter doesn’t keep a copy of the link. To share again, replace it.`
                : undefined
          }
        >
          <MRow
            title={
              active.followLatest
                ? gt`Includes Future Edits`
                : gt`Version ${{ version: active.version }} Only`
            }
            subtitle={gt`Expires ${{ date: new Date(active.expiresAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) }}`}
            detailColor="secondaryInk"
          />
          {availableLink ? (
            <MRow
              title={gt`Share Link`}
              disabled={busy !== null}
              action
              accessory="none"
              onPress={() => void shareLink(availableLink)}
            />
          ) : null}
          <MRow
            destructive
            disabled={busy !== null}
            title={gt`Revoke Link`}
            accessory={busy === "revoke" ? "spinner" : "none"}
            onPress={() =>
              Dialog.confirm({
                title: gt`Revoke This Link?`,
                message: gt`Anyone with the link will lose access immediately.`,
                confirmText: gt`Revoke Link`,
                destructive: true,
                onConfirm: () => void update("revoke"),
              })
            }
          />
        </MSection>
      ) : null}
      <MSection
        header={active ? gt`Replacement Link` : gt`New Link`}
        captionInk={MatterColors.secondaryInk}
        footer={availability}
      >
        <MRow
          title={title}
          subtitle={gt`Version ${{ version }}`}
          detailColor="secondaryInk"
          icon={{ name: "doc.fill", tile: MatterColors.indigo }}
        />
        {canCreate && status.value.canFollowLatest ? (
          <MSwitchRow
            title={gt`Include Future Edits`}
            value={followLatest}
            disabled={busy !== null}
            onValueChange={setIncludeEdits}
          />
        ) : null}
        {canCreate ? (
          <MRow
            action
            title={createLabel}
            disabled={busy !== null}
            accessory={busy === "create" ? "spinner" : "none"}
            onPress={() =>
              Dialog.confirm({
                title: active
                  ? gt`Replace the Current Link?`
                  : followLatest
                    ? gt`Share Future Edits?`
                    : gt`Create a Read-Only Link?`,
                message: active
                  ? [gt`The old link will stop working immediately.`, availability].join("\n\n")
                  : availability,
                confirmText: createLabel,
                destructive: !!active,
                onConfirm: () => void update("create"),
              })
            }
          />
        ) : null}
      </MSection>
    </MGroupedScreen>
  );
}
