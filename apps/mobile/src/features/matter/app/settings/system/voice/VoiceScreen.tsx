import { ReadAloudSection } from "../../../../../settings/ReadAloudSection";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { MenuAction } from "@react-native-menu/menu";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { CLOUD_SPEECH_LABELS } from "@t3tools/contracts/speech";
import { speechModelDownloadPercent } from "@t3tools/shared/speech";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import type { SFSymbol } from "expo-symbols";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { Linking, StyleSheet, useColorScheme, View } from "react-native";

import * as Dialog from "../../../../../../components/ui/Dialog";
import { mSource as m } from "gt-react-native";
import { formatBytes } from "@t3tools/shared/formatBytes";
import {
  isMicrophoneDevice,
  type MicrophoneEntry,
  type MicrophoneKind,
  microphoneEntryKey,
} from "../../../../../../lib/microphonePriority";
import { makePermissionStatusAtom } from "../../../../../../lib/permissionStatusAtom";
import {
  useEnvironments,
  type EnvironmentPresentation,
} from "../../../../../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../../../../state/preferences";
import { useAtomCommand } from "../../../../../../state/use-atom-command";
import { useVoiceModels } from "../../../../../settings/VoiceModelSection";
import {
  deviceMicrophoneOrder,
  localVoiceTranscriberAtom,
} from "../../../../../voice-input/VoiceInputProvider";
import {
  chooseVoiceDestination,
  cloudVoiceConnectionAtom,
  hasEnvironmentVoiceCapture,
  voiceConnectionAtom,
  voiceGrantAtom,
} from "../../../../../voice-input/voiceDestination";
import type { VoiceGrant } from "../../../../../voice-input/voiceGrantStorage";
import { useMatterNavigation, type SettingsStackParamList } from "../../../navigation/matterRoutes";
import { AccessibleMenuView } from "../../../ui/AccessibleMenuView";
import { selectionHaptic } from "../../../ui/haptics";
import { MRow, MSection, MSwitchRow } from "../../../ui/MList";
import { VoiceModeSettingsSection } from "../../../voice/VoiceModeSettings";
import { VoicePickerSection } from "../../../voice/VoicePickerSection";
import { MGroupedScreen } from "../../../ui/MScreen";
import { MSymbol } from "../../../ui/MSymbol";
import { MText } from "../../../ui/MText";
import { MatterSpace, useLayoutMargin, useMatterTint } from "../../../ui/tokens";
import { MCheckRow } from "../../kit/MSettingsRows";
import { isSpeechModelDownloading } from "./voiceModelRows";

type MicrophonePermission = "checking" | "granted" | "ask" | "denied";

function toMicrophonePermission(response: {
  readonly granted: boolean;
  readonly canAskAgain: boolean;
}): MicrophonePermission {
  return response.granted ? "granted" : response.canAskAgain ? "ask" : "denied";
}

const readMicrophonePermission = () =>
  getRecordingPermissionsAsync().then(toMicrophonePermission, (): MicrophonePermission => "ask");

const microphonePermissionAtom = makePermissionStatusAtom<MicrophonePermission>({
  label: "matter:microphone-permission",
  initial: "checking",
  read: readMicrophonePermission,
});

const KINDS: Record<
  MicrophoneKind,
  {
    readonly label: string | Msg;
    readonly row: string;
    readonly rowDescription: string;
    readonly icon: SFSymbol;
  }
> = {
  wired: {
    label: msg({ context: "microphone connection type" })`Wired`,
    row: msg("Other Wired"),
    rowDescription: msg("Headsets and USB microphones not listed here"),
    icon: "cable.connector",
  },
  bluetooth: {
    label: msg("Bluetooth"),
    row: msg("Other Bluetooth"),
    rowDescription: msg("AirPods, headsets, and cars not listed here"),
    icon: "headphones",
  },
  builtIn: {
    label: msg({ context: "microphone connection type" })`Built-in`,
    row: msg("Built-in Microphone"),
    rowDescription: msg("The microphone on this device"),
    icon: "iphone",
  },
  carPlay: {
    label: "CarPlay",
    row: "CarPlay",
    rowDescription: msg("The car’s microphone"),
    icon: "car",
  },
};

function saveDestination(id: EnvironmentId | null) {
  try {
    chooseVoiceDestination(id);
  } catch {
    Dialog.alert(
      m(msg("Could not save transcription choice")),
      m(
        msg(
          "Dictation on an environment is off for this session. Save again before closing the app, or your previous choice may return when it restarts.",
        ),
      ),
    );
  }
}

export function VoiceScreen() {
  const margin = useLayoutMargin();
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const transcriber = useAtomValue(localVoiceTranscriberAtom);
  const grant = useAtomValue(voiceGrantAtom);
  const { environments, isReady } = useEnvironments();
  const grantEnvironment = grant
    ? environments.find(
        (environment) => environment.environmentId === grant.destination.environmentId,
      )
    : undefined;
  const permission = useAtomValue(microphonePermissionAtom);
  const setPermission = useAtomSet(microphonePermissionAtom);
  const requestPermission = () =>
    void requestRecordingPermissionsAsync()
      .then(toMicrophonePermission, readMicrophonePermission)
      .then(setPermission);
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const ready = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const preferences = AsyncResult.isSuccess(preferencesResult) ? preferencesResult.value : null;
  const entries = deviceMicrophoneOrder(preferences?.microphones);
  const soundCuesEnabled = preferences?.voiceSoundCuesEnabled !== false;
  const thinkingCueEnabled = preferences?.voiceThinkingCueEnabled !== false;

  // Transforms apply to the stored order, so a device recorded meanwhile is kept.
  const move = (key: string, steps: number) => {
    void savePreferences({
      transform: (current) => {
        const next = [...deviceMicrophoneOrder(current.microphones)];
        const from = next.findIndex((entry) => microphoneEntryKey(entry) === key);
        const to = Math.min(next.length - 1, Math.max(0, from + steps));
        if (from === -1 || from === to) return {};
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved!);
        return { microphones: next };
      },
    });
  };
  const forget = (key: string) => {
    void savePreferences({
      transform: (current) => ({
        microphones: deviceMicrophoneOrder(current.microphones).filter(
          (entry) => microphoneEntryKey(entry) !== key,
        ),
      }),
    });
  };

  return (
    <MGroupedScreen>
      <MSection
        header={gt`Transcribe With`}
        footer={
          !grant && transcriber === null
            ? gt`Dictation on this device needs iOS 26 or later, a supported device, and a supported language. Your keyboard’s dictation is separate.`
            : undefined
        }
      >
        <MCheckRow
          title={gt`This Device`}
          subtitle={gt`Audio stays on this device and is transcribed here.`}
          checked={!grant}
          onPress={() => saveDestination(null)}
        />
        {hasEnvironmentVoiceCapture
          ? environments.map((environment) => (
              <MachineChoice
                key={environment.environmentId}
                environment={environment}
                selected={grant?.destination.environmentId === environment.environmentId}
                onCloudOnly={() =>
                  navigation.navigate("VoiceCloud", { environmentId: environment.environmentId })
                }
              />
            ))
          : null}
        {isReady && grant && !grantEnvironment ? (
          <MCheckRow
            title={gt`Previously Selected Machine`}
            subtitle={gt`No longer paired`}
            checked
            disabled
            onPress={() => {}}
          />
        ) : null}
      </MSection>
      {hasEnvironmentVoiceCapture && grantEnvironment ? (
        <MethodSection environment={grantEnvironment} grant={grant} />
      ) : null}
      {hasEnvironmentVoiceCapture ? (
        <MSection
          footer={gt`Attach a recording instead of transcribing it when the model supports audio.`}
        >
          <MSwitchRow
            title={gt`Raw Audio`}
            value={preferences?.rawAudioEnabled === true}
            disabled={!ready}
            onValueChange={(rawAudioEnabled) => void savePreferences({ rawAudioEnabled })}
          />
        </MSection>
      ) : null}
      {permission === "ask" || permission === "denied" ? (
        <MSection
          header={permission === "denied" ? gt`Microphone Access` : undefined}
          footer={
            permission === "ask"
              ? gt`Allow microphone access to record and to see your microphones.`
              : gt`Turn on microphone access for ${{ product: "T3 Code" }} in Settings to use voice input.`
          }
        >
          <MRow
            title={permission === "ask" ? gt`Allow Microphone Access` : gt`Open Settings`}
            action
            accessory="none"
            onPress={permission === "ask" ? requestPermission : () => void Linking.openSettings()}
          />
        </MSection>
      ) : null}
      <VoicePickerSection />
      <VoiceModeSettingsSection />
      <View style={{ marginHorizontal: margin }}>
        <ReadAloudSection />
      </View>
      <MSection
        header={gt`Sound Cues`}
        footer={
          soundCuesEnabled
            ? gt`Sounds play when dictation starts or stops and when Voice Mode opens or closes. The thinking pulse plays once when your turn ends and Matter starts thinking.`
            : gt`Sounds play when dictation starts or stops and when Voice Mode opens or closes.`
        }
      >
        <MSwitchRow
          title={gt`Voice & Dictation Sounds`}
          value={soundCuesEnabled}
          disabled={!ready}
          onValueChange={(value) => void savePreferences({ voiceSoundCuesEnabled: value })}
        />
        {soundCuesEnabled ? (
          <MSwitchRow
            title={gt`Voice Mode Thinking Pulse`}
            value={thinkingCueEnabled}
            disabled={!ready}
            onValueChange={(value) => void savePreferences({ voiceThinkingCueEnabled: value })}
          />
        ) : null}
      </MSection>
      <MSection
        header={gt`Preferred Microphones`}
        iconInset
        footer={gt`Voice input uses the first connected microphone in this list. A wired or Bluetooth microphone is added by name the first time you dictate with it connected; until then it falls under Other. Tap a microphone to move it or forget it.`}
      >
        {entries.map((entry, index) => {
          const key = microphoneEntryKey(entry);
          return (
            <MicrophoneRow
              key={key}
              entry={entry}
              position={index + 1}
              count={entries.length}
              disabled={!ready}
              onMove={(steps) => move(key, steps)}
              onForget={isMicrophoneDevice(entry) ? () => forget(key) : undefined}
            />
          );
        })}
      </MSection>
    </MGroupedScreen>
  );
}

function MachineChoice(props: {
  readonly environment: EnvironmentPresentation;
  readonly selected: boolean;
  /** Called instead of a local grant when the machine only offers cloud transcription. */
  readonly onCloudOnly: () => void;
}) {
  const gt = useGT();
  const { environment } = props;
  const local = useAtomValue(voiceConnectionAtom(environment.environmentId)) !== null;
  const cloud = useAtomValue(cloudVoiceConnectionAtom(environment.environmentId)) !== null;
  const usable = local || cloud;
  return (
    <MCheckRow
      title={environment.label}
      subtitle={
        environment.connection.phase !== "connected"
          ? gt`Not connected`
          : !usable
            ? gt`Transcription unavailable`
            : gt`Transcribes finished recordings`
      }
      checked={props.selected}
      disabled={!usable}
      onPress={() => {
        if (!local) return props.onCloudOnly();
        Dialog.confirm({
          title: gt`Send microphone audio to ${{ environment: environment.label }}?`,
          message: gt`Finished recordings will be sent to ${{ destination: environment.displayUrl ?? environment.label }} for transcription. You can switch back to This device at any time.`,
          confirmText: gt`Use Machine`,
          onConfirm: () => saveDestination(environment.environmentId),
        });
      }}
    />
  );
}

/** How the chosen machine transcribes: its own model or a cloud provider with your key. */
function MethodSection(props: {
  readonly environment: EnvironmentPresentation;
  readonly grant: VoiceGrant | null;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const { environment, grant } = props;
  const id = environment.environmentId;
  const destination = grant?.destination.environmentId === id ? grant.destination : null;
  const cloudCapable =
    environment.serverConfig?.environment.capabilities.cloudVoiceTranscription === true ||
    destination?.kind === "cloud";
  const cloudUsable = useAtomValue(cloudVoiceConnectionAtom(id)) !== null;
  const cloud = destination?.kind === "cloud" ? destination : null;
  return (
    <MSection header={gt`Method on ${{ environment: environment.label }}`}>
      <LocalModelRow
        environmentId={id}
        label={environment.label}
        selected={destination?.kind === "environment"}
      />
      {cloudCapable ? (
        <MRow
          leading={<CheckSlot checked={cloud !== null} />}
          title={gt`Cloud Provider`}
          subtitle={
            cloud
              ? `${CLOUD_SPEECH_LABELS[cloud.provider]}${cloud.provider === "openrouter" ? ` · ${cloud.model}` : ""}`
              : cloudUsable
                ? gt`Use your own API key`
                : gt`Not connected`
          }
          disabled={!cloudUsable}
          onPress={() => navigation.navigate("VoiceCloud", { environmentId: id })}
        />
      ) : null}
    </MSection>
  );
}

function LocalModelRow(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly selected: boolean;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const voice = useVoiceModels(props.environmentId, props.label);
  const { status } = voice;
  if (!voice.connection || !status || !status.supported) {
    return (
      <MRow
        leading={<CheckSlot checked={props.selected} />}
        title={gt`Local Model`}
        subtitle={
          !voice.connection
            ? gt`Not available on this machine`
            : status?.supported === false
              ? status.reason
              : gt`Checking…`
        }
        disabled
      />
    );
  }
  const active = status.state === "missing-model" ? null : status;
  const pending = voice.models.find(isSpeechModelDownloading);
  const open = () => navigation.navigate("VoiceModels", { environmentId: props.environmentId });
  return (
    <MRow
      leading={<CheckSlot checked={props.selected} />}
      title={active?.model ?? gt`Local Model`}
      subtitle={
        pending
          ? pending.state === "verifying"
            ? gt`Verifying ${{ model: pending.name }}…`
            : gt`Downloading ${{ model: pending.name }} · ${{ percent: speechModelDownloadPercent(pending.downloaded ?? 0, pending.size) }}%`
          : active
            ? gt`Local model · ${{ size: formatBytes(active.size) }}`
            : voice.canManage
              ? gt`No model installed · Choose one to download`
              : gt`No model installed · Add one using ${{ product: "T3 Code" }} on ${{ environment: props.label }}`
      }
      onPress={() => {
        if (!props.selected) saveDestination(props.environmentId);
        // Switching to an installed model needs no further step.
        if (props.selected || !active) open();
      }}
    />
  );
}

/** Wi-Fi's leading checkmark: the chosen method, beside a row that also opens its settings. */
function CheckSlot(props: { readonly checked: boolean }) {
  const tint = useMatterTint();
  return (
    <View style={styles.checkSlot}>
      {props.checked ? (
        <MSymbol name="checkmark" size={15} weight="semibold" tintColor={tint} />
      ) : null}
    </View>
  );
}

function MicrophoneRow(props: {
  readonly entry: MicrophoneEntry;
  readonly position: number;
  readonly count: number;
  readonly disabled: boolean;
  readonly onMove: (steps: number) => void;
  readonly onForget: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const scheme = useColorScheme();
  const { entry, onForget } = props;
  const kind = KINDS[entry.kind];
  const device = isMicrophoneDevice(entry);
  const title = device ? entry.name : messages(kind.row);
  const canMoveUp = props.position > 1;
  const canMoveDown = props.position < props.count;
  const actions: MenuAction[] = [
    {
      id: "top",
      title: gt`Move to Top`,
      image: "arrow.up.to.line",
      attributes: canMoveUp ? undefined : { disabled: true },
    },
    {
      id: "up",
      title: gt`Move Up`,
      image: "arrow.up",
      attributes: canMoveUp ? undefined : { disabled: true },
    },
    {
      id: "down",
      title: gt`Move Down`,
      image: "arrow.down",
      attributes: canMoveDown ? undefined : { disabled: true },
    },
    ...(onForget
      ? [
          {
            id: "forget",
            title: gt({ context: "verb, forget a microphone" })`Forget`,
            image: "trash",
            attributes: { destructive: true },
          } satisfies MenuAction,
        ]
      : []),
  ];
  const run = (id: string) => {
    selectionHaptic();
    if (id === "top") props.onMove(1 - props.position);
    else if (id === "up") props.onMove(-1);
    else if (id === "down") props.onMove(1);
    else if (id === "forget") onForget?.();
  };
  const row = (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={gt`${{ title }}, ${{ kind: messages(kind.label) }}, ${{ position: props.position }} of ${{ count: props.count }}`}
      accessibilityState={{ disabled: props.disabled }}
      accessibilityActions={[
        ...(canMoveUp ? [{ name: "up", label: gt`Move Up` }] : []),
        ...(canMoveDown ? [{ name: "down", label: gt`Move Down` }] : []),
        ...(onForget
          ? [{ name: "forget", label: gt({ context: "verb, forget a microphone" })`Forget` }]
          : []),
      ]}
      onAccessibilityAction={({ nativeEvent }) => run(nativeEvent.actionName)}
      style={styles.micRow}
    >
      <View style={styles.micIcon}>
        <MSymbol name={kind.icon} size={20} color="secondaryLabel" />
      </View>
      <View style={styles.text}>
        <MText color={props.disabled ? "tertiaryLabel" : "label"}>{title}</MText>
        <MText variant="footnote" color="secondaryLabel">
          {device ? messages(kind.label) : messages(kind.rowDescription)}
        </MText>
      </View>
      <MText color="tertiaryLabel" tabular>
        {props.position}
      </MText>
    </View>
  );
  if (props.disabled) return row;
  return (
    <AccessibleMenuView
      title={title}
      actions={actions}
      themeVariant={scheme === "dark" ? "dark" : "light"}
      shouldOpenOnLongPress={false}
      isAnchoredToRight
      onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
    >
      {row}
    </AccessibleMenuView>
  );
}

const styles = StyleSheet.create({
  checkSlot: { width: 17, alignItems: "center" },
  micRow: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  micIcon: { width: MatterSpace.iconTile, alignItems: "center" },
  text: { flex: 1, minWidth: 0, gap: 1 },
});
