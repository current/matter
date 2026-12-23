import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  ASIDE_DEFAULT_LAUNCH_CHOICES,
  ASIDE_DEFAULT_LAUNCH_OPTIONS,
  asideLaunchBody,
  formatAsideModelName,
  type AsideLaunchChoices,
  type AsideLaunchOptions,
} from "@t3tools/client-runtime/matter/aside";
import { shortHostLabel } from "@t3tools/client-runtime/matter/host-label";
import type { AsideEffort, EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, TextInput, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useComposerQuietInk } from "../composer/ComposerRow";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { MMenuRow, type MChoice } from "../settings/kit/MSettingsRows";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection, MSwitchRow, useMatterRowTextEdge } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors, useMatterTint, useMatterTintFill } from "../ui/tokens";
import { fetchAsideLaunchOptions, postAsideLaunch } from "./asideApi";
import {
  ASIDE_EFFORT_LABELS,
  ASIDE_PERMISSION_LABELS,
  ASIDE_SPEED_LABELS,
  asideErrorMessage,
} from "./asideCopy";
import { noteAsideLaunch, useAsideList } from "./asideStore";

type Loaded = {
  readonly environmentId: EnvironmentId;
  readonly options: AsideLaunchOptions | null;
};

/**
 * A new Aside chat, composed as Mail composes a message: what to do first, then how Aside runs it
 * (each a native pop-up). Start launches it on its machine and opens the chat where chats open.
 */
export function NewAsideChatSheet() {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useMatterNavigation();
  const openChat = useOpenChat();
  const tint = useMatterTint();
  const tintFill = useMatterTintFill();
  const quietInk = useComposerQuietInk();
  const { fontScale } = useWindowDimensions();
  const list = useAsideList();
  const [picked, setPicked] = useState<EnvironmentId | null>(null);
  const machine =
    list.machines.find((entry) => entry.environmentId === picked)?.environmentId ??
    list.machines[0]?.environmentId ??
    null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const current = loaded !== null && loaded.environmentId === machine ? loaded : null;
  // Permission must show before a launch, so Start waits until the machine's options are read.
  const optionsStatus =
    current === null ? "loading" : current.options === null ? "failed" : "ready";
  const options = current?.options ?? ASIDE_DEFAULT_LAUNCH_OPTIONS;
  const [prompt, setPrompt] = useState("");
  const [choices, setChoices] = useState<AsideLaunchChoices>(ASIDE_DEFAULT_LAUNCH_CHOICES);
  const [starting, setStarting] = useState(false);
  const started = useRef(false);
  const choose = (next: Partial<AsideLaunchChoices>) =>
    setChoices((current) => ({ ...current, ...next }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads what the machine's Aside can start with over HTTP
  useEffect(() => {
    if (machine === null) return;
    let live = true;
    fetchAsideLaunchOptions(machine).then(
      (next) => live && setLoaded({ environmentId: machine, options: next }),
      () => live && setLoaded({ environmentId: machine, options: null }),
    );
    return () => {
      live = false;
    };
  }, [machine]);
  const retryOptions = () => {
    if (machine === null) return;
    setLoaded(null);
    fetchAsideLaunchOptions(machine).then(
      (next) => setLoaded({ environmentId: machine, options: next }),
      () => setLoaded({ environmentId: machine, options: null }),
    );
  };

  const text = prompt.trim();
  const canStart = text.length > 0 && machine !== null && !starting && optionsStatus === "ready";
  const start = useStableCallback(() => {
    if (!canStart || machine === null) return;
    setStarting(true);
    postAsideLaunch(machine, asideLaunchBody(text, choices, options)).then(
      ({ sessionId, session }) => {
        started.current = true;
        successHaptic();
        noteAsideLaunch(machine, sessionId, text, session);
        navigation.goBack();
        openChat({ environmentId: machine, threadId: `aside:${sessionId}` });
      },
      (cause: unknown) => {
        setStarting(false);
        errorHaptic();
        Dialog.alert(gt`Couldn’t Start the Chat`, asideErrorMessage(cause, gt));
      },
    );
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel and Start are native bar items
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Cancel`,
          disabled: starting,
          onPress: () => navigation.goBack(),
        },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: starting
            ? gt`Starting…`
            : gt({ context: "header button, launches a new Aside chat" })`Start`,
          variant: canStart ? "done" : "plain",
          tintColor: canStart ? tintFill : undefined,
          disabled: !canStart,
          onPress: () => start(),
        },
      ],
    });
  }, [navigation, gt, canStart, starting, start, tintFill]);

  usePreventRemove(text.length > 0, ({ data }) => {
    if (started.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (starting) return;
    Dialog.confirm({
      title: gt`Discard This Chat?`,
      message: gt`What you typed will be lost.`,
      cancelText: gt`Keep Editing`,
      confirmText: gt({ context: "throw away an unsent Aside chat" })`Discard`,
      destructive: true,
      onConfirm: () => navigation.dispatch(data.action),
    });
  });

  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const onTextLayout = useMatterRowTextEdge();
  if (machine === null) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="globe"
          title={gt`Aside Is Off`}
          description={gt`Turn on Aside in Settings → Bots and add-ons on a connected machine to start a chat there.`}
        />
      </MGroupedScreen>
    );
  }

  const defaultLabel = (name: string) => gt`${{ name }} (Default)`;
  const choicesOf = <Value extends string>(
    ids: ReadonlyArray<{
      readonly id: Value;
      readonly label: string | null;
      readonly available: boolean;
    }>,
    fallback: string | null,
    word: (id: Value, label: string | null) => string,
  ): MChoice<Value>[] =>
    ids.map((entry) => {
      const name = word(entry.id, entry.label);
      return {
        value: entry.id,
        label: entry.id === fallback ? defaultLabel(name) : name,
        disabled: !entry.available,
        ...(entry.available ? {} : { description: gt`Not connected` }),
      };
    });
  const efforts = options.efforts.map((id) => ({ id, label: null, available: true }));
  const hostEntry = list.machines.find((entry) => entry.environmentId === machine);
  const hostName = hostEntry ? shortHostLabel(hostEntry.label) : null;
  const machineChoices = list.machines.map((entry) => ({
    value: entry.environmentId,
    label: entry.label,
  }));

  return (
    <MGroupedScreen>
      <MSection
        footer={
          hostName === null
            ? gt`Aside works in its own browser on your Mac and reports back here.`
            : gt`Aside works in its own browser on ${{ host: hostName }} and reports back here.`
        }
      >
        <View style={styles.textRow} onLayout={onTextLayout}>
          <TextInput
            editable={!starting}
            accessibilityLabel={gt`Task for Aside`}
            autoFocus
            multiline
            maxLength={20_000}
            placeholder={gt`Give Aside a task or ask anything`}
            placeholderTextColor={quietInk}
            selectionColor={tint}
            value={prompt}
            onChangeText={setPrompt}
            textAlignVertical="top"
            style={[styles.input, { minHeight: Math.max(110, 66 * fontScale) }]}
          />
        </View>
      </MSection>
      <MSection>
        {machineChoices.length > 1 ? (
          <MMenuRow
            title={gt`Machine`}
            choices={machineChoices}
            selected={machine}
            onSelect={(next) => {
              setPicked(next);
              // Models and profiles belong to the machine.
              setChoices((current) => ({
                ...ASIDE_DEFAULT_LAUNCH_CHOICES,
                incognito: current.incognito,
              }));
            }}
          />
        ) : null}
        {optionsStatus === "loading" ? (
          <MRow title={gt`Reading Aside’s Settings…`} disabled />
        ) : optionsStatus === "failed" ? (
          <MRow
            title={gt`Couldn’t Read Aside’s Settings`}
            subtitle={gt`You can start the chat once its permission and model load.`}
            value={gt`Try Again`}
            onPress={retryOptions}
          />
        ) : null}
        {options.permissions.length > 0 ? (
          <MMenuRow
            title={gt({ context: "what Aside may do without asking" })`Permission`}
            choices={choicesOf(options.permissions, options.defaults.permission, (id) =>
              messages(ASIDE_PERMISSION_LABELS[id] ?? id),
            )}
            selected={choices.permission ?? options.defaults.permission ?? undefined}
            onSelect={(permission) => choose({ permission })}
          />
        ) : null}
        {options.models.length > 0 ? (
          <MMenuRow
            title={gt`Model`}
            choices={choicesOf(options.models, options.defaults.model, (id) =>
              formatAsideModelName(id),
            )}
            selected={choices.model ?? options.defaults.model ?? undefined}
            onSelect={(model) => choose({ model })}
          />
        ) : null}
        <MMenuRow<AsideEffort | "aside-default">
          title={gt({ context: "how hard Aside thinks" })`Effort`}
          choices={[
            ...(options.defaults.effort === null
              ? [{ value: "aside-default" as const, label: gt`Aside’s Default` }]
              : []),
            ...choicesOf(efforts, options.defaults.effort, (id) =>
              messages(ASIDE_EFFORT_LABELS[id]),
            ),
          ]}
          selected={choices.effort ?? options.defaults.effort ?? "aside-default"}
          onSelect={(effort) => choose({ effort: effort === "aside-default" ? null : effort })}
        />
        {options.speeds.length > 0 ? (
          <MMenuRow
            title={gt({ context: "how fast Aside browses" })`Speed`}
            choices={choicesOf(options.speeds, options.defaults.speed, (id) =>
              messages(ASIDE_SPEED_LABELS[id] ?? id),
            )}
            selected={choices.speed ?? options.defaults.speed ?? undefined}
            onSelect={(speed) => choose({ speed })}
          />
        ) : null}
        {options.profiles.length > 0 ? (
          <MMenuRow<string>
            title={gt({ context: "an Aside browser profile" })`Profile`}
            choices={[
              { value: "aside-default", label: gt`Aside’s Default` },
              ...choicesOf(options.profiles, null, (id, name) => name ?? id),
            ]}
            selected={choices.profile ?? "aside-default"}
            onSelect={(profile) =>
              choose({ profile: profile === "aside-default" ? null : profile })
            }
          />
        ) : null}
        {options.incognito ? (
          <MSwitchRow
            title={gt`Incognito`}
            value={choices.incognito}
            onValueChange={(incognito) => choose({ incognito })}
          />
        ) : null}
      </MSection>
      <View style={{ height: keyboardHeight }} />
    </MGroupedScreen>
  );
}

const styles = StyleSheet.create({
  textRow: { paddingHorizontal: 16, paddingVertical: 11 },
  input: { fontSize: 17, letterSpacing: -0.43, padding: 0, color: MatterColors.label },
});
