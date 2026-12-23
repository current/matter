import { usePreventRemove } from "@react-navigation/native";
import {
  hostedFailureText,
  hostedLinkPreview,
  hostedSignInNote,
  hostedStorageNote,
  shareLinkHost,
} from "@t3tools/client-runtime/matter/share-hosting";
import {
  type MatterArtifactLinkHost,
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { ActivityIndicator, Platform, Share } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { useEnvironmentServerConfig } from "../../../../state/entities";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../../state/session";
import {
  artifactShareOrigin,
  artifactLinkDraft,
  resolveCanonicalArtifactShareUrl,
} from "../api/artifactSharing";
import { artifactClient } from "../api/artifactClient";
import { chatArtifacts } from "../api/chatArtifacts";
import { botArtifacts, isArtifactsUnavailable } from "../api/matterBotArtifacts";
import { isMatterBotsRequestError } from "../api/matterBots";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { MTextFieldRow } from "../settings/kit/MSettingsRows";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors } from "../ui/tokens";
import type { ArtifactStackParams } from "./BotArtifactsSheet";
import { ShareHostRow, ShareSignInRow } from "./ShareHostRows";
import { describeArtifactError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

export function BotArtifactLink() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<ArtifactStackParams>();
  const {
    params: { owner, id, title, version },
  } = useMatterRoute<ArtifactStackParams, "ArtifactLink">();
  const { environmentId } = owner;
  const session = useEnvironmentSessionId(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const operate = canOperate && read && session !== null;
  const api = artifactClient(owner);
  const grant = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const revokeOnly = owner.botId === undefined && !grant;
  const connection = usePreparedConnection(environmentId);
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const customDomain = serverConfig?.settings.customShareDomain ?? null;
  const remoteOrigin =
    connection._tag === "Some" ? artifactShareOrigin(connection.value.httpBaseUrl) : null;
  const ownOrigin = customDomain
    ? (artifactShareOrigin(customDomain) ?? remoteOrigin)
    : remoteOrigin;
  const [generation, setGeneration] = useState(0);
  const status = useBotRequest(
    async () =>
      owner.botId === undefined
        ? chatArtifacts(owner).shareStatus(remoteOrigin, customDomain, id)
        : botArtifacts.shareStatus(owner, id),
    operate && !revokeOnly,
    JSON.stringify([
      environmentId,
      session,
      owner.botId,
      owner.threadId,
      id,
      version,
      ownOrigin,
      customDomain,
      generation,
    ]),
  );
  // The computer keeps a hash of a random link, so it can be copied only from here, until this closes.
  const [issued, setIssued] = useState<Awaited<ReturnType<typeof api.createShare>> | null>(null);
  const [slugDraft, setSlugDraft] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [slugConflict, setSlugConflict] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<"create" | "refresh" | "revoke" | null>(null);
  const pending = useRef(false);
  const [revoked, setRevoked] = useState(false);
  usePreventRemove(busy !== null, () => {});

  const active = status.value?.share;
  const followLatest = status.value?.canFollowLatest === true;
  const [picked, setPicked] = useState<MatterArtifactLinkHost | null>(null);
  const hosting = status.value?.hosting;
  const linkHost = shareLinkHost(hosting, picked, active);
  const hosted = linkHost === "matter" ? hosting : undefined;
  const origin = hosted?.origin ?? ownOrigin;
  const needsSignIn = hosted?.signedIn === false;
  // Edits to a link already on the page host need the account too.
  const canUpdate =
    grant && read && (active?.hosted ? hosting?.signedIn !== false : ownOrigin !== null);
  const slugValue = slugDraft ?? active?.slug ?? "";
  const { slug: parsedSlug, keepsAddress } = artifactLinkDraft(
    slugValue,
    !hosted === !active?.hosted ? active?.slug : null,
  );
  const slugInvalid = parsedSlug === null;
  const shareLink = async (url: string) => {
    const content = Platform.OS === "android" ? { message: url } : { url };
    try {
      await Share.share(content);
    } catch {
      Dialog.alert(
        gt`Couldn’t Share the Link`,
        gt`The link is active. Try sharing it again or revoke it.`,
      );
    }
  };
  const copyLink = async (url: string) => {
    try {
      await Clipboard.setStringAsync(url);
      setCopiedUrl(url);
      successHaptic();
    } catch {
      errorHaptic();
    }
  };
  const update = async (action: "create" | "refresh" | "revoke") => {
    if (
      pending.current ||
      !operate ||
      !navigation.isFocused() ||
      !readEnvironmentScope(environmentId, AuthOrchestrationReadScope) ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      (!status.value && !revokeOnly)
    )
      return;
    if (
      action !== "revoke" &&
      ((action === "create" ? !origin || needsSignIn : !canUpdate) ||
        !grant ||
        !readEnvironmentScope(environmentId, AuthAccessWriteScope) ||
        (action === "create" && slugInvalid) ||
        stale)
    )
      return;
    pending.current = true;
    setBusy(action);
    setSlugConflict(false);
    const slug = parsedSlug ?? undefined;
    try {
      if (action === "refresh") {
        await api.refreshShare(id, version);
        successHaptic();
      } else if (action === "create") {
        const result = await api.createShare(id, version, remoteOrigin, followLatest, {
          slug,
          customDomain,
          hosted: hosted !== undefined,
        });
        setIssued(result);
        setSlugDraft(null);
        setCopiedUrl(null);
        successHaptic();
        if (navigation.isFocused()) void shareLink(result.url);
      } else {
        await api.revokeShare(id);
        if (revokeOnly) setRevoked(true);
        setIssued(null);
        setSlugDraft(null);
        setCopiedUrl(null);
        successHaptic();
      }
    } catch (error) {
      const conflict =
        action === "create" && isMatterBotsRequestError(error) && error.status === 409
          ? parsedSlug
            ? await api.shareConflict(id, version).catch(() => null)
            : "version"
          : null;
      if (conflict === "slug") {
        setSlugConflict(true);
        errorHaptic();
        pending.current = false;
        setBusy(null);
        return;
      }
      if (conflict === "version") setStale(true);
      if (action !== "refresh") setIssued(null);
      errorHaptic();
      Dialog.alert(
        action === "refresh"
          ? gt`Couldn’t Share the Link`
          : action === "create"
            ? gt`Couldn’t Create the Link`
            : gt`Couldn’t Revoke the Link`,
        conflict === "version"
          ? gt`This file has changed. Reopen it from Artifacts to share the latest version.`
          : action === "create" && isArtifactsUnavailable(error)
            ? gt`The computer didn’t confirm the link settings. Check the active link before sharing.`
            : (hostedFailureText(
                isMatterBotsRequestError(error) ? (error.code ?? undefined) : undefined,
                action === "revoke" ? "end" : action,
                m,
              ) ?? describeArtifactError(error, gt)),
      );
    }
    setGeneration((value) => value + 1);
    pending.current = false;
    setBusy(null);
  };

  const revokeRow = (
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
  );
  // An older computer's chat link status includes a reusable token, so only revocation is available without access.write.
  if (operate && revokeOnly)
    return (
      <MGroupedScreen>
        <MSection
          header={title}
          footer={gt`This device can’t grant access to a file. You can still share a copy.`}
        >
          {revoked ? (
            <MRow title={gt`Done`} action accessory="none" onPress={() => navigation.goBack()} />
          ) : (
            revokeRow
          )}
        </MSection>
      </MGroupedScreen>
    );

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
                  : unsupported && owner.botId === undefined
                    ? gt`Check your connection and try again.`
                    : unsupported
                      ? gt`Update Matter on the bot’s computer to share links. You can still share a file or text.`
                      : describeArtifactError(error, gt)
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

  const canCreate = grant && read && origin !== null && !needsSignIn;
  const canonicalActiveUrl =
    owner.botId === undefined || active?.hosted
      ? active?.url
      : active
        ? resolveCanonicalArtifactShareUrl({
            url: active.url ?? (issued?.expiresAt === active.expiresAt ? issued.url : null),
            slug: active.slug,
            origin: remoteOrigin,
            customDomain,
          })
        : null;
  const availableLink =
    canonicalActiveUrl ??
    (issued &&
    active &&
    issued.expiresAt === active.expiresAt &&
    issued.followLatest === active.followLatest &&
    (issued.followLatest ? active.version >= issued.version : active.version === issued.version) &&
    canCreate
      ? issued.url
      : null);
  const createLabel =
    keepsAddress && active?.version === version
      ? gt`Update Link`
      : active
        ? gt`Replace Link`
        : gt`Create Link`;
  const availability = stale
    ? gt`This file has changed. Reopen it from Artifacts to share the latest version.`
    : !grant || !read
      ? gt`This device can’t grant access to a file. You can still share a copy.`
      : hosted && needsSignIn
        ? [hostedSignInNote(hosted.origin, m), hostedStorageNote(m)].join(" ")
        : !origin
          ? gt`Other devices can’t use this address. Connect to a network address they can reach, or share a copy.`
          : hosted
            ? [
                followLatest
                  ? gt`Anyone with the link can read version ${{ version }} and every new version as it’s saved, until the link ends in 7 days or you revoke it.`
                  : gt`Anyone with the link can read version ${{ version }} for 7 days. This link won’t include later edits.`,
                hostedStorageNote(m),
              ].join(" ")
            : followLatest
              ? gt`Anyone with the link who can reach ${{ origin }} can read version ${{ version }} and every new version as it’s saved, including edits by bots and routines. Access ends in 7 days or when you revoke the link.`
              : gt`Anyone with the link who can reach ${{ origin }} can read version ${{ version }} for 7 days. This link won’t include later edits.`;
  const slugFooter = slugConflict
    ? gt`That custom slug is already in use. Choose another name.`
    : slugInvalid
      ? gt`Use 3–64 letters, numbers, or hyphens, starting and ending with a letter or number.`
      : parsedSlug && hosted
        ? hostedLinkPreview(hosted.origin, parsedSlug)
        : parsedSlug && origin
          ? (resolveCanonicalArtifactShareUrl({
              slug: parsedSlug,
              origin: remoteOrigin,
              customDomain,
            }) ?? undefined)
          : gt`Optional custom address instead of a random token link.`;
  return (
    <MGroupedScreen keyboard>
      {active ? (
        <MSection
          header={gt`Active Link`}
          captionInk={MatterColors.secondaryInk}
          footer={
            // An older computer still sends a chat's random link again.
            active.hosted || (owner.botId === undefined && canonicalActiveUrl)
              ? undefined
              : availableLink
                ? active.slug
                  ? gt`Custom links stay viewable here until revoked or expired.`
                  : gt`You can share or copy this link again until you leave this screen.`
                : canCreate
                  ? gt`Matter doesn’t keep a copy of a random token link. To share again, replace it.`
                  : undefined
          }
        >
          <MRow
            title={
              active.version < version
                ? gt`Version ${{ version: active.version }}`
                : active.followLatest
                  ? gt`Includes Future Edits`
                  : gt`Version ${{ version: active.version }} Only`
            }
            subtitle={[
              availableLink,
              active.expiresAt === null
                ? gt`Never expires`
                : gt`Expires ${{ date: new Date(active.expiresAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) }}`,
            ]
              .filter(Boolean)
              .join("\n")}
            detailColor="secondaryInk"
          />
          {!canUpdate && active.hosted && grant && read && active.version < version ? (
            <ShareSignInRow
              environmentId={environmentId}
              onSignedIn={() => setGeneration((value) => value + 1)}
            />
          ) : null}
          {canUpdate && active.version < version ? (
            <MRow
              title={gt`Update Link`}
              disabled={busy !== null || stale}
              action
              accessory={busy === "refresh" ? "spinner" : "none"}
              onPress={() => void update("refresh")}
            />
          ) : null}
          {availableLink ? (
            <MRow
              title={copiedUrl === availableLink ? gt`Copied Link` : gt`Copy Link`}
              disabled={busy !== null}
              action
              accessory="none"
              onPress={() => void copyLink(availableLink)}
            />
          ) : null}
          {availableLink ? (
            <MRow
              title={gt`Share Link`}
              disabled={busy !== null}
              action
              accessory="none"
              onPress={() => void shareLink(availableLink)}
            />
          ) : null}
          {revokeRow}
        </MSection>
      ) : null}
      <MSection
        header={active ? gt`Replacement Link` : gt`New Link`}
        captionInk={MatterColors.secondaryInk}
        footer={[needsSignIn ? null : slugFooter, availability].filter(Boolean).join("\n\n")}
      >
        <MRow
          title={title}
          subtitle={gt`Version ${{ version }}`}
          detailColor="secondaryInk"
          icon={{ name: "doc.fill", tile: MatterColors.indigo }}
        />
        {hosting && grant && read ? (
          <ShareHostRow
            title={gt`Opens From`}
            hosting={hosting}
            value={linkHost}
            disabled={busy !== null}
            onSelect={(host) => {
              setPicked(host);
              setSlugConflict(false);
            }}
          />
        ) : null}
        {hosted && needsSignIn && grant && read ? (
          <ShareSignInRow
            environmentId={environmentId}
            onSignedIn={() => setGeneration((value) => value + 1)}
          />
        ) : null}
        {canCreate ? (
          <MTextFieldRow
            title={gt`Custom Slug`}
            value={slugValue}
            placeholder={gt`Optional (e.g. q3-roadmap)`}
            disabled={busy !== null}
            onChangeText={(next) => {
              setSlugConflict(false);
              setSlugDraft(next);
            }}
          />
        ) : null}
        {canCreate ? (
          <MRow
            action
            title={createLabel}
            disabled={busy !== null || slugInvalid || stale || slugConflict}
            accessory={busy === "create" ? "spinner" : "none"}
            onPress={() =>
              Dialog.confirm({
                title: keepsAddress
                  ? gt`Update the Current Link?`
                  : active
                    ? gt`Replace the Current Link?`
                    : followLatest
                      ? gt`Share Future Edits?`
                      : gt`Create a Read-Only Link?`,
                message: active
                  ? [
                      keepsAddress
                        ? gt`Anyone with the current link will still have access at the same address. Change or clear the custom slug to retire that address.`
                        : gt`The old link will stop working immediately.`,
                      availability,
                    ].join("\n\n")
                  : availability,
                confirmText: createLabel,
                destructive: !!active && !keepsAddress,
                onConfirm: () => void update("create"),
              })
            }
          />
        ) : null}
      </MSection>
    </MGroupedScreen>
  );
}
