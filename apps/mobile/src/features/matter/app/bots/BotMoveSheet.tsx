import { StackActions, useIsFocused } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  transferComputer,
  type TransferCheckpoint,
} from "@t3tools/client-runtime/matter/bot-transfer";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { useAppActive } from "../../../../lib/appState";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useMachineBot, useMatterBots, type MachineBot } from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors, useMatterTintFill } from "../ui/tokens";
import { BotMoveForm } from "./BotMoveForm";
import { hasMoveConnection, useMoveConnection, type MoveConnection } from "./botMoveHost";
import { forgetMove, readMove } from "./botMoveRecovery";

export function BotMoveSheet() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { params } = useMatterRoute<MatterRootParamList, "BotMove">();
  const focused = useIsFocused();
  const active = useAppActive();
  const entry = useMachineBot(params.environmentId, params.botId);
  const tintColor = useMatterTintFill();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native Done item dismisses the sheet, including its recovery and empty states
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          variant: "done",
          label: gt`Done`,
          tintColor,
          onPress: () => {
            if (navigation.isFocused()) navigation.goBack();
          },
        },
      ],
    });
  }, [gt, navigation, tintColor]);

  if (!active || !focused) return null;
  return entry ? (
    <MoveSource key={JSON.stringify([params.environmentId, params.botId])} entry={entry} />
  ) : (
    <Reconnect />
  );
}

function Reconnect() {
  const gt = useGT();
  return (
    <MGroupedScreen>
      <MEmptyState
        symbol="desktopcomputer"
        title={gt`Computer Unavailable`}
        description={gt`Reconnect both computers with permission to read and operate bots. Then reopen Move Bot to check for an unfinished move.`}
      />
    </MGroupedScreen>
  );
}

type Machine = { environmentId: EnvironmentId; label: string };
type Origin = { entry: MachineBot; source: MoveConnection; label: string };

function MoveSource({ entry }: { entry: MachineBot }) {
  const source = useMoveConnection(entry.environmentId);
  const roster = useMatterBots();
  const [attempt, setAttempt] = useState(0);
  const [choice, choose] = useState<EnvironmentId | null>(null);
  const selected = useMoveConnection(choice ?? entry.environmentId);
  if (!source || roster.failedIds.includes(source.id)) return <Reconnect />;
  const machines = roster.machines.map((m) => ({
    environmentId: m.environmentId,
    label: transferComputer(m, roster.machines).label,
  }));
  const original = machines.find((m) => m.environmentId === source.id);
  if (!original) return <Reconnect />;
  return (
    <MovePicker
      key={JSON.stringify([
        source.session,
        source.baseUrl,
        attempt,
        choice,
        selected?.session,
        selected?.baseUrl,
        choice &&
          machines.some((m) => m.environmentId === choice) &&
          !roster.failedIds.includes(choice),
      ])}
      choice={choice}
      choose={choose}
      entry={entry}
      source={source}
      label={original.label}
      targets={machines.filter(
        (m) => m.environmentId !== source.id && !roster.failedIds.includes(m.environmentId),
      )}
      reload={() => {
        choose(null);
        setAttempt((n) => n + 1);
      }}
    />
  );
}

function MovePicker({
  targets,
  choice,
  choose,
  reload,
  ...origin
}: Origin & {
  targets: readonly Machine[];
  choice: EnvironmentId | null;
  choose: (id: EnvironmentId | null) => void;
  reload: () => void;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { entry, source, label } = origin;
  const { id: botId, name } = entry.bot;
  const [resume, setResume] = useState<TransferCheckpoint | null | "invalid" | "loading">(
    "loading",
  );
  const [failed, setFailed] = useState(false);
  const mounted = useRef(false);
  const current = useStableCallback(
    () => mounted.current && hasMoveConnection(source) && navigation.isFocused(),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only a confirmed local checkpoint may resume a partially written copy
  useLayoutEffect(() => {
    mounted.current = true;
    void readMove({ environmentId: source.id, botId }).then(
      (saved) => {
        if (!current()) return;
        if (saved && saved.destinationId !== choice) choose(saved.destinationId);
        else setResume(saved);
      },
      () => {
        if (current()) setResume("invalid");
      },
    );
    return () => {
      mounted.current = false;
    };
  }, [botId, choice, choose, current, source.id]);
  const pick = useStableCallback((id: EnvironmentId) => {
    if (current() && !resume && targets.some((m) => m.environmentId === id)) choose(id);
  });
  const discard = () => {
    Dialog.confirm({
      title: gt`Forget This Move?`,
      message: gt`This removes retry information from this device. Neither bot will be changed or deleted. Check both computers before you start again.`,
      cancelText: gt`Cancel`,
      confirmText: gt`Forget Move`,
      destructive: true,
      onConfirm: () => {
        if (!current()) return;
        void forgetMove({ environmentId: source.id, botId }).then(
          () => {
            if (current()) reload();
          },
          () => {
            if (current()) setFailed(true);
          },
        );
      },
    });
  };
  const forget = (
    <MSection footer={failed ? gt`Couldn’t remove retry information.` : undefined}>
      <MRow title={gt`Forget Move`} destructive accessory="none" onPress={discard} />
    </MSection>
  );
  if (resume === "loading")
    return (
      <MGroupedScreen>
        <MSection>
          <MRow title={gt`Checking for an unfinished move…`} accessory="spinner" />
        </MSection>
      </MGroupedScreen>
    );
  if (resume === "invalid")
    return (
      <MGroupedScreen>
        <MSection>
          <MRow
            title={gt`Couldn’t read the saved move.`}
            subtitle={gt`Check both computers for a paused copy before starting over.`}
          />
          <MRow action title={gt`Try Again`} onPress={reload} accessory="none" />
        </MSection>
        {forget}
      </MGroupedScreen>
    );
  const destinationId = resume?.destinationId ?? choice;
  const target = targets.find((m) => m.environmentId === destinationId);
  if (target)
    return (
      <ConnectedMove
        key={target.environmentId}
        {...origin}
        target={target}
        resume={resume}
        change={() => choose(null)}
        reload={reload}
        forget={resume ? forget : null}
      />
    );
  const owner = gt`${{ name }} on ${{ computer: label }}`;
  return (
    <MGroupedScreen>
      <MSection
        header={owner}
        footer={
          resume
            ? gt`Reconnect this computer to verify the paused copy. A different computer can’t resume this move.`
            : gt`Review the copy before moving. The original pauses only after the copy is verified.`
        }
      >
        {resume ? (
          <MRow
            title={gt`Unfinished Move`}
            subtitle={`@${resume.handle} · ${resume.destinationId}`}
          />
        ) : targets.length ? (
          targets.map((t) => (
            <MRow
              key={t.environmentId}
              title={t.label}
              icon={{ name: "desktopcomputer", tile: MatterColors.indigo }}
              onPress={() => pick(t.environmentId)}
            />
          ))
        ) : (
          <MRow title={gt`Connect another computer with Matter Bots enabled.`} />
        )}
      </MSection>
      {resume ? forget : null}
    </MGroupedScreen>
  );
}

type ConnectedProps = Origin & {
  target: Machine;
  change: () => void;
  reload: () => void;
  resume: TransferCheckpoint | null;
  forget: React.ReactNode;
};
function ConnectedMove(props: ConnectedProps) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const destination = useMoveConnection(props.target.environmentId);
  if (!destination || props.source.baseUrl === destination.baseUrl)
    return (
      <MGroupedScreen>
        <MSection
          header={props.target.label}
          footer={gt`Check the connection and your permissions on this computer.`}
        >
          <MRow title={gt`Computer Unavailable`} />
          {!props.resume ? (
            <MRow title={gt`Choose Another Computer`} action onPress={props.change} />
          ) : null}
        </MSection>
        {props.forget}
      </MGroupedScreen>
    );
  return (
    <BotMoveForm
      key={JSON.stringify([destination.session, destination.baseUrl])}
      {...props}
      destination={destination}
      onOpen={(botId) => {
        if (navigation.isFocused() && hasMoveConnection(destination))
          navigation.dispatch(
            StackActions.popTo("BotSettings", { environmentId: destination.id, botId }),
          );
      }}
    />
  );
}
