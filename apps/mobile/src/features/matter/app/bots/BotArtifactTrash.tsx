import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, usePreventRemove } from "@react-navigation/native";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { ActivityIndicator } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { isAppActive } from "../../../../lib/appState";
import { useDeadlinePassed } from "../../../../lib/clock";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../../../state/session";
import { type ArtifactOwner, changeTrashedArtifact } from "../api/artifactClient";
import { chatArtifacts } from "../api/chatArtifacts";
import { botArtifacts } from "../api/matterBotArtifacts";
import { isMatterBotsRequestError, useMachineBot, useMatterBots } from "../api/matterBots";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { TabletopMenu } from "../navigation/TabletopDeck";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors } from "../ui/tokens";
import { artifactIcons } from "./artifactIcons";
import type { ArtifactStackParams } from "./BotArtifactsSheet";
import { describeArtifactError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

export function useArtifactPage<T>(
  owner: ArtifactOwner,
  load: (owner: ArtifactOwner) => Promise<T>,
  operateOnly = false,
) {
  const gt = useGT();
  const navigation = useMatterNavigation<ArtifactStackParams>();
  const { environmentId, botId } = owner;
  const entry = useMachineBot(environmentId, botId ?? "");
  const roster = useMatterBots();
  const { presentation } = useEnvironmentPresentation(environmentId);
  const session = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const expired = useDeadlinePassed(session?.expiresAt?.epochMilliseconds ?? null);
  const connection = usePreparedConnection(environmentId);
  const origin = Option.getOrNull(connection)?.httpBaseUrl;
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const focused = useIsFocused();
  const canManage =
    operate &&
    read &&
    !expired &&
    session?.sessionId !== undefined &&
    origin !== undefined &&
    presentation?.connection.phase === "connected" &&
    (botId === undefined || (entry !== null && !roster.failedIds.includes(environmentId)));
  const allowed = operateOnly || botId === undefined ? canManage : read && !expired;
  const list = useBotRequest(
    () => load(owner),
    focused && allowed,
    JSON.stringify([
      environmentId,
      botId,
      owner.threadId,
      session?.sessionId,
      origin,
      allowed,
      canManage,
    ]),
  );
  // Keep stale rows disabled during the refresh, but allow dismissal once the write finishes.
  const [busy, setBusy] = useState<{ id: string; snapshot: T | null; writing: boolean } | null>(
    null,
  );
  if (busy && busy.snapshot !== list.value) setBusy(null);
  const busyId = busy?.id ?? null;
  const pending = useRef(false);
  usePreventRemove(busy?.writing === true, () => {});

  // A native menu or confirmation can outlive the list, the connection or the operator's session.
  const current = useStableCallback((snapshot: T | null) => {
    const live = appAtomRegistry.get(environmentSession.sessionStateValueAtom(environmentId));
    return (
      snapshot !== null &&
      list.value === snapshot &&
      canManage &&
      navigation.isFocused() &&
      isAppActive() &&
      live?.sessionId === session?.sessionId &&
      (!live?.expiresAt || live.expiresAt.epochMilliseconds > Date.now()) &&
      Option.getOrNull(
        appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
      )?.httpBaseUrl === origin &&
      readEnvironmentScope(environmentId, AuthOrchestrationReadScope) &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    );
  });
  const change = async (id: string, title: string, request: () => Promise<unknown>) => {
    if (pending.current || busyId !== null || !current(list.value)) return;
    pending.current = true;
    setBusy({ id, snapshot: list.value, writing: true });
    let failure: { error: unknown } | null = null;
    try {
      await request();
    } catch (error) {
      failure = { error };
    }
    pending.current = false;
    setBusy({ id, snapshot: list.value, writing: false });
    const notify = current(list.value);
    list.reload();
    if (!notify) return;
    if (!failure) return successHaptic();
    const { error } = failure;
    errorHaptic();
    Dialog.alert(
      title,
      isMatterBotsRequestError(error) && (error.status === 404 || error.status === 409)
        ? gt`This artifact changed or is no longer available.`
        : describeArtifactError(error, gt),
    );
  };
  return { entry, focused, allowed, canManage, list, busyId, change };
}

export function BotArtifactTrash() {
  const gt = useGT();
  const { params: owner } = useMatterRoute<ArtifactStackParams, "ArtifactTrash">();
  const { allowed, list, busyId, change } = useArtifactPage(
    owner,
    async (target) =>
      target.botId === undefined
        ? chatArtifacts(target).list(true)
        : botArtifacts.listTrash(target),
    true,
  );
  return (
    <MGroupedScreen>
      {!allowed || list.error !== null ? (
        <MEmptyState
          page
          symbol="trash"
          title={gt`Couldn’t Load Trash`}
          description={
            allowed
              ? describeArtifactError(list.error, gt)
              : gt`Check your connection and try again.`
          }
        >
          {allowed ? (
            <MButton title={gt`Try Again`} size="small" variant="tinted" onPress={list.reload} />
          ) : null}
        </MEmptyState>
      ) : list.value === null ? (
        <ActivityIndicator accessibilityLabel={gt`Loading Trash`} style={{ marginTop: 64 }} />
      ) : list.value.length === 0 ? (
        <MEmptyState page symbol="trash" title={gt`Trash Is Empty`} />
      ) : (
        <MSection
          iconInset
          captionInk={MatterColors.secondaryInk}
          footer={
            owner.botId === undefined
              ? undefined
              : gt`Items stay here and count toward this bot’s limits until permanently deleted. Restoring won’t reactivate shared links.`
          }
        >
          {list.value.map((file) => (
            <MRow
              key={"trashId" in file ? file.trashId : file.id}
              title={file.title}
              icon={artifactIcons[file.kind]}
              subtitle={[
                gt`Version ${{ version: file.version }}`,
                new Date(file.trashedAt!).toLocaleString([], {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              ].join(" · ")}
              detailColor="secondaryInk"
              accessory={
                busyId === file.id ? (
                  "spinner"
                ) : (
                  <TabletopMenu
                    icon="ellipsis.circle"
                    label={gt`Actions for ${{ name: file.title }}`}
                    title={file.title}
                    items={[
                      {
                        id: "restore",
                        title: gt`Restore`,
                        icon: "arrow.uturn.backward",
                        disabled: busyId !== null,
                        onPress: () =>
                          void change(file.id, gt`Couldn’t Restore Artifact`, () =>
                            changeTrashedArtifact(owner, file, "restore"),
                          ),
                      },
                      {
                        id: "delete",
                        title: gt`Delete Permanently`,
                        icon: "trash",
                        destructive: true,
                        disabled: busyId !== null,
                        onPress: () =>
                          Dialog.confirm({
                            title: gt`Permanently Delete “${{ title: file.title }}”?`,
                            message: gt`All versions will be deleted. This can’t be undone.`,
                            confirmText: gt`Delete Permanently`,
                            destructive: true,
                            onConfirm: () =>
                              void change(file.id, gt`Couldn’t Delete Artifact`, () =>
                                changeTrashedArtifact(owner, file, "deletePermanently"),
                              ),
                          }),
                      },
                    ]}
                  />
                )
              }
            />
          ))}
        </MSection>
      )}
    </MGroupedScreen>
  );
}
