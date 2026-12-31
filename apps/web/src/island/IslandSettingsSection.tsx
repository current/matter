import { voiceModeKeys, type VoiceModeKeys } from "@t3tools/client-runtime/matter/voice-runtime";
import { setCloudSpeechKey } from "@t3tools/client-runtime/voice-input";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { MATTER_READ_ALOUD_VOICE } from "@t3tools/contracts/readAloud";
import { isMacPlatform } from "../lib/utils";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { msg, T, useGT, useMessages } from "gt-react";
import { ExternalLinkIcon, RadioIcon, Volume2Icon } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AdvancedGroup, AdvancedSettings } from "../components/settings/AdvancedSettings";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { useMatterApiConfig, type MatterApiConfig } from "../addons/matterApi";
import {
  libraryVoiceLabel,
  MatterVoiceLibraryDialog,
  useMatterVoiceList,
} from "../components/matter/voice/MatterVoiceLibraryDialog";
import { Switch } from "../components/ui/switch";
import {
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "../components/settings/settingsLayout";
import { useSearchableSetting } from "../components/settings/settingsSearch";
import { getClientSettings, updateClientSettings } from "../hooks/useSettings";
import { ensureLocalApi } from "../localApi";
import { useEnvironment, usePrimaryEnvironmentId } from "../state/environments";
import { environmentSummaries } from "../state/presentation";
import { useEnvironmentScope, usePreparedConnection } from "../state/session";
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
import { VoiceWave } from "./VoiceWave";
import { useVoiceModeReady, VOICE_CREDENTIALS_CHANGED_EVENT } from "./useVoiceModeReady";
import { useNativeVoiceRuntimeExpected } from "./voiceNativeRuntime";
import {
  ELEVENLABS_VOICE_ID_PATTERN,
  getIslandSettings,
  ISLAND_DEFAULTS,
  updateIslandSettings,
  updateVoiceAssistantSettings,
  useIslandSettings,
  useGlobalSettings,
} from "./islandSettingsStore";
import {
  buildVoiceApiConfig,
  fetchVoicePreviewAudio,
  fetchVoiceTtsInfo,
  postVoiceCredentials,
} from "./voiceApiConfig";
import {
  buildVoiceSpeakOptions,
  setVoiceModeOpen,
  syncVoiceTtsPreferencesToServer,
} from "./voiceAssistantStore";
import type { IslandShortcutMode } from "../../../../matter/island/types";
import type { VoiceOverlayMode } from "../../../../matter/voice-assistant/voiceOrbPanel";
import {
  isVoiceOrbStyle,
  VOICE_ORB_STYLES,
} from "../../../../matter/voice-assistant/voiceOrbState";
import { VOICE_ORB_VISUALS } from "./voiceOrb/voiceOrbStyles";
import {
  DEFAULT_ELEVENLABS_VOICE_SETTINGS,
  DEFAULT_VOICE_ASSISTANT_SETTINGS,
  type ElevenLabsTtsModel,
  type VoiceAssistantSettings,
  type VoiceSpeakRequest,
  type VoiceTtsProvider,
} from "../../../../matter/voice-assistant/types";

const SHORTCUT_OPTIONS: ReadonlyArray<{
  readonly value: IslandShortcutMode;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    value: "control",
    label: msg("Control (⌃⌃)"),
    hint: msg("Double-tap Control to open; hold it to dictate"),
  },
  {
    value: "option",
    label: msg("Option (⌥⌥)"),
    hint: msg("Double-tap Option to open; hold it to dictate"),
  },
  {
    value: "command-shift-space",
    label: msg("⌘⇧Space"),
    hint: msg("Standard global shortcut"),
  },
  {
    value: "off",
    label: msg("Off"),
    hint: msg("Open by clicking the notch"),
  },
];

/** The visuals go by their names in Lilt. */
const VOICE_OVERLAY_OPTIONS: ReadonlyArray<{
  readonly value: VoiceOverlayMode;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    value: "orb",
    label: msg("Floating card"),
    hint: msg("A card with captions, Mute and End above the Dock"),
  },
  {
    value: "island",
    label: msg("Island only"),
    hint: msg("The wave in the notch"),
  },
];

const DEFAULT_MODE_OPTIONS: ReadonlyArray<{
  readonly value: "smart" | "assistant" | "dictation";
  readonly label: string;
  readonly hint: string;
}> = [
  {
    value: "smart",
    label: msg("Smart routing"),
    hint: msg("Routes approvals, thread replies, and Matter Assistant commands automatically"),
  },
  {
    value: "assistant",
    label: msg("Matter Assistant"),
    hint: msg("Always talk to Matter to manage projects, threads, and tools"),
  },
  {
    value: "dictation",
    label: msg("Direct dictation"),
    hint: msg("Dictate directly into the selected thread"),
  },
];

const TTS_PROVIDER_OPTIONS: ReadonlyArray<{
  readonly value: VoiceTtsProvider;
  readonly label: string;
}> = [
  { value: "auto", label: msg("Auto") },
  { value: "elevenlabs", label: msg("ElevenLabs") },
  { value: "deepgram", label: msg("Deepgram Aura-2") },
  { value: "openai", label: msg("OpenAI TTS") },
  { value: "macos", label: msg("macOS native voice") },
  { value: "browser", label: msg("Browser speech synthesis") },
  { value: "off", label: msg("Off (visual only)") },
];

const DEEPGRAM_VOICE_OPTIONS: ReadonlyArray<{
  readonly value: string;
  readonly label: string;
}> = [
  { value: "", label: msg("Thalia (warm, default)") },
  { value: "aura-2-thalia-en", label: msg("Thalia (warm, default)") },
  { value: "aura-2-asteria-en", label: msg("Asteria (bright)") },
  { value: "aura-2-apollo-en", label: msg("Apollo (warm male)") },
  { value: "aura-2-orion-en", label: msg("Orion (calm male)") },
  { value: "aura-2-luna-en", label: msg("Luna (friendly)") },
  { value: "aura-2-arcas-en", label: msg("Arcas (deep male)") },
  { value: "aura-2-helena-en", label: msg("Helena (articulate)") },
];

const OPENAI_VOICE_OPTIONS: ReadonlyArray<{
  readonly value: string;
  readonly label: string;
}> = [
  { value: "", label: msg("Coral (warm, default)") },
  { value: "coral", label: msg("Coral (warm, default)") },
  { value: "nova", label: msg("Nova (bright)") },
  { value: "alloy", label: msg("Alloy (neutral)") },
  { value: "ash", label: msg("Ash (crisp)") },
  { value: "sage", label: msg("Sage (calm)") },
  { value: "onyx", label: msg("Onyx (deep)") },
  { value: "shimmer", label: msg("Shimmer (expressive)") },
];

const ELEVENLABS_MODEL_OPTIONS: ReadonlyArray<{
  readonly value: ElevenLabsTtsModel;
  readonly label: string;
}> = [
  { value: "eleven_v4_turbo", label: msg("Eleven v4 Turbo (fast, recommended)") },
  { value: "eleven_flash_v2_5", label: msg("Eleven Flash v2.5 (lowest latency)") },
  { value: "eleven_v3_conversational", label: msg("Eleven v3 Conversational (expressive)") },
  { value: "eleven_v4", label: msg("Eleven v4 (studio quality)") },
];

const ELEVENLABS_VOICE_OPTIONS: ReadonlyArray<{
  readonly value: string;
  readonly label: string;
}> = [
  { value: "SAz9YHcvj6GT2YYXdXww", label: msg("River (relaxed)") },
  { value: "EXAVITQu4vr4xnSDxMaL", label: msg("Sarah (reassuring, default)") },
  { value: "cgSgspJ2msm6clMCkdW9", label: msg("Jessica (playful)") },
  { value: "cjVigY5qzO86Huf0OWal", label: msg("Eric (smooth)") },
  { value: "CwhRBWXzGAHq8TQ4Fs17", label: msg("Roger (laid-back)") },
  { value: "bIHbv24MWmeRgasZH58o", label: msg("Will (relaxed optimist)") },
  { value: "hpp4J3VqNfWAUOO0d1Us", label: msg("Bella (professional)") },
  { value: "XrExE9yKIg1WjnnlVkGX", label: msg("Matilda (knowledgeable)") },
  { value: "IKne3meq5aSn9XLyUdCD", label: msg("Charlie (deep, energetic)") },
  { value: "iP95p4xoKVk53GoZ742B", label: msg("Chris (down-to-earth)") },
];

const DEFAULT_VOICE_SENTINEL = "__default__";

type CredentialProvider = "deepgram" | "elevenlabs" | "openrouter";

const KEY_PAGES: Record<CredentialProvider, string> = {
  elevenlabs: "https://elevenlabs.io/app/settings/api-keys",
  deepgram: "https://console.deepgram.com/",
  openrouter: "https://openrouter.ai/settings/keys",
};

function GetKeyButton({ provider }: { readonly provider: CredentialProvider }) {
  return (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      onClick={() => void ensureLocalApi().shell.openExternal(KEY_PAGES[provider])}
    >
      <T>Get a key</T>
      <ExternalLinkIcon className="size-3.5" />
    </Button>
  );
}

const KEY_NAMES: Record<CredentialProvider, string> = {
  elevenlabs: "ElevenLabs",
  deepgram: "Deepgram",
  openrouter: "OpenRouter",
};

/**
 * The keys Voice Mode can't start without, in the order Settings shows them. The Mac's runtime
 * needs all three; a browser only has to hear you, and answers and speaks with what is there.
 */
function missingVoiceKeys(
  keys: VoiceModeKeys,
  nativeRuntime: boolean,
): ReadonlyArray<CredentialProvider> {
  if (!nativeRuntime) return keys.deepgram ? [] : ["deepgram"];
  return [
    ...(keys.elevenlabs ? [] : ["elevenlabs" as const]),
    ...(keys.deepgram ? [] : ["deepgram" as const]),
    ...(keys.llm ? [] : ["openrouter" as const]),
  ];
}

/** Saves or, when empty, removes a key, then says which keys Voice Mode has. */
async function storeVoiceKey(
  prepared: PreparedConnection,
  provider: CredentialProvider,
  key: string,
  sharesVoice: boolean,
) {
  const api = buildVoiceApiConfig(prepared, window.location.origin);
  // Deepgram's key is Voice Mode's alone, as ElevenLabs' was on servers from before it was shared.
  if (provider === "deepgram" || (provider === "elevenlabs" && !sharesVoice)) {
    const result = await postVoiceCredentials(
      api,
      provider === "elevenlabs" ? { elevenlabsApiKey: key } : { deepgramApiKey: key },
    );
    if (!result.ok) throw new Error(result.reason);
  } else {
    await runEnvironmentSpeech(setCloudSpeechKey(prepared, provider, key || null));
  }
  return { info: await fetchVoiceTtsInfo(api) };
}

/** One saved key: whether it is there, and a field to add, change or remove it. Never shows it. */
function VoiceKeyRow({
  provider,
  added,
  editable,
  open,
  onOpenChange,
  saving,
  error,
  removeWarning,
  onSave,
  ...row
}: {
  readonly provider: CredentialProvider;
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** Null until the machine answers. */
  readonly added: boolean | null;
  readonly editable: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly saving: boolean;
  readonly error: string;
  readonly removeWarning: string;
  readonly onSave: (key: string) => void;
}) {
  const gt = useGT();
  return (
    <SettingsRow
      {...row}
      control={
        <div className="flex items-center gap-2">
          {added ? (
            <span className="text-xs text-muted-foreground">
              <T>Added</T>
            </span>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!editable || added === null || saving}
            aria-expanded={open}
            aria-label={
              open
                ? undefined
                : added
                  ? gt`Change ${{ company: KEY_NAMES[provider] }} key`
                  : gt`Add ${{ company: KEY_NAMES[provider] }} key`
            }
            onClick={() => onOpenChange(!open)}
          >
            {open ? <T>Cancel</T> : added ? <T>Change…</T> : <T>Add…</T>}
          </Button>
        </div>
      }
    >
      {open ? (
        <VoiceKeyForm
          provider={provider}
          added={added === true}
          saving={saving}
          removeWarning={removeWarning}
          onSave={onSave}
        />
      ) : null}
      {error ? (
        <p role="alert" className="mt-1.5 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </SettingsRow>
  );
}

function VoiceKeyForm({
  provider,
  added,
  saving,
  removeWarning,
  onSave,
}: {
  readonly provider: CredentialProvider;
  readonly added: boolean;
  readonly saving: boolean;
  readonly removeWarning: string;
  readonly onSave: (key: string) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState("");
  const [removing, setRemoving] = useState(false);
  if (removing)
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm">{removeWarning}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={() => setRemoving(false)}
        >
          <T>Keep key</T>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="destructive-outline"
          disabled={saving}
          onClick={() => onSave("")}
        >
          <T>Remove key</T>
        </Button>
      </div>
    );
  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.trim()) onSave(draft.trim());
      }}
    >
      <div className="min-w-full flex-1 sm:min-w-48">
        <Input
          type="password"
          size="sm"
          autoFocus
          value={draft}
          disabled={saving}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={added ? gt`Paste a new key to replace it` : gt`Paste your key`}
          autoComplete="off"
          aria-label={gt`${{ company: KEY_NAMES[provider] }} API key`}
        />
      </div>
      {added ? (
        <Button
          type="button"
          size="sm"
          variant="destructive-outline"
          disabled={saving}
          onClick={() => setRemoving(true)}
        >
          <T>Remove key…</T>
        </Button>
      ) : (
        <GetKeyButton provider={provider} />
      )}
      <Button type="submit" size="sm" disabled={saving || !draft.trim()}>
        {saving ? <T>Saving...</T> : <T>Save</T>}
      </Button>
    </form>
  );
}

async function fetchAndPlayVoicePreview(
  api: MatterApiConfig,
  payload: VoiceSpeakRequest,
  audioRef: { current: HTMLAudioElement | null },
  urlRef: { current: string | null },
): Promise<"ok" | "http_error" | "play_error"> {
  if (audioRef.current) {
    audioRef.current.pause();
    audioRef.current = null;
  }
  if (urlRef.current) {
    URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  }
  try {
    const blob = await fetchVoicePreviewAudio(api, payload);
    if (!blob) {
      return "http_error";
    }
    const url = URL.createObjectURL(blob);
    urlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;
    audio.onended = () => {
      if (urlRef.current === url) {
        URL.revokeObjectURL(url);
        urlRef.current = null;
      }
      if (audioRef.current === audio) {
        audioRef.current = null;
      }
    };
    await audio.play();
    return "ok";
  } catch {
    return "play_error";
  }
}

/** Settings → General: the notch island, desktop only. */
export function IslandSettingsSection() {
  const gt = useGT();
  const messages = useMessages();
  const searchableSetting = useSearchableSetting();
  const islandBridge = window.desktopBridge?.island;
  const settings = useIslandSettings();
  const globalVoice = useGlobalSettings();
  const [previewListening, setPreviewListening] = useState(false);
  if (!islandBridge || !isMacPlatform(navigator.platform)) return null;
  const activeShortcut =
    SHORTCUT_OPTIONS.find((item) => item.value === settings.shortcut) ?? SHORTCUT_OPTIONS[0]!;

  return (
    <SettingsSection id="matter-island" title={gt`Matter Island`}>
      <SettingsRow
        {...searchableSetting("matter-island-enabled")}
        devicePreference
        description={gt`Answer agents, capture a prompt or task, and drop files at the notch without leaving the app you are in.`}
        resetAction={
          settings.enabled !== ISLAND_DEFAULTS.enabled ? (
            <SettingResetButton
              ariaLabel={gt`Reset notch island to default`}
              onClick={() => updateIslandSettings({ enabled: ISLAND_DEFAULTS.enabled })}
            />
          ) : null
        }
        control={
          <Switch
            checked={settings.enabled}
            onCheckedChange={(checked) => updateIslandSettings({ enabled: checked })}
            aria-label={gt`Enable Matter Island`}
          />
        }
      />

      {settings.enabled ? (
        <>
          <SettingsRow
            {...searchableSetting("matter-island-shortcut")}
            devicePreference
            description={gt`Opens the island over any app without switching Spaces. Hold the key while it is open to dictate.`}
            resetAction={
              settings.shortcut !== ISLAND_DEFAULTS.shortcut ? (
                <SettingResetButton
                  ariaLabel={gt`Reset island shortcut to default`}
                  onClick={() => updateIslandSettings({ shortcut: ISLAND_DEFAULTS.shortcut })}
                />
              ) : null
            }
            control={
              <Select
                value={settings.shortcut}
                onValueChange={(value) => {
                  if (value) updateIslandSettings({ shortcut: value as IslandShortcutMode });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Island shortcut`}>
                  <SelectValue>{messages(activeShortcut.label)}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {SHORTCUT_OPTIONS.map((option) => (
                    <SelectItem
                      key={option.value}
                      value={option.value}
                      disabled={
                        isMacPlatform(navigator.platform) &&
                        option.value === "option" &&
                        globalVoice.settings.shortcut === "right-option"
                      }
                    >
                      <span className="flex flex-col">
                        <span>{messages(option.label)}</span>
                        <span className="text-xs text-muted-foreground">
                          {messages(option.hint)}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />

          <SettingsRow
            {...searchableSetting("matter-island-notifications")}
            devicePreference
            description={gt`Show who is working beside the notch, and peek for a moment when an agent needs you.`}
            resetAction={
              settings.showNotifications !== ISLAND_DEFAULTS.showNotifications ? (
                <SettingResetButton
                  ariaLabel={gt`Reset island notifications to default`}
                  onClick={() =>
                    updateIslandSettings({
                      showNotifications: ISLAND_DEFAULTS.showNotifications,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.showNotifications}
                onCheckedChange={(checked) => updateIslandSettings({ showNotifications: checked })}
                aria-label={gt`Enable notch notifications`}
              />
            }
          />

          <SettingsRow
            {...searchableSetting("matter-island-voice-visual")}
            description={gt`The wave in the notch while you dictate or Voice Mode is listening or speaking.`}
            control={
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setPreviewListening((prev) => !prev)}
                >
                  {previewListening ? <T>Idle</T> : <T>Preview active</T>}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void islandBridge.openPanel({ startVoice: false })}
                >
                  <T>Open Island</T>
                </Button>
              </div>
            }
          >
            <div className="mt-3 flex h-24 items-center justify-center rounded-xl border border-border/70 bg-popover">
              <VoiceWave
                state={previewListening ? "listening" : "idle"}
                level={previewListening ? 0.65 : 0.15}
                width={180}
                height={72}
              />
            </div>
          </SettingsRow>
        </>
      ) : null}
    </SettingsSection>
  );
}

/** The search targets inside More Voice Mode settings, which opens for them. */
const FOLDED_VOICE_SETTINGS = [
  "global-voice-mode",
  "matter-global-voice-shortcut",
  "matter-global-voice-target",
  "matter-voice-orb-style",
  "matter-voice-overlay",
  "matter-voice-default-mode",
  "matter-voice-silence-timeout",
  "matter-voice-barge-in",
  "matter-voice-speak-replies",
  "matter-voice-sound-cues",
  "matter-voice-proactive-briefings",
  "matter-voice-tts-provider",
  "matter-voice-deepgram-key",
  "matter-voice-openrouter-key",
];

/**
 * Settings → Voice: the one voice and ElevenLabs key that read aloud (`children`) and Voice Mode
 * share, then Voice Mode.
 */
export function VoiceAssistantSettingsSections({
  globalVoice,
  children,
}: {
  /** The Mac's shortcut for Voice Mode in any app. */
  readonly globalVoice?: ReactNode;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const searchableSetting = useSearchableSetting();
  const settings = useIslandSettings();
  const va = settings.voiceAssistant;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentIds = useAtomValue(environmentSummaries.environmentIdsAtom);
  const targetEnvironmentId = primaryEnvironmentId ?? environmentIds[0] ?? null;
  const prepared = Option.getOrNull(usePreparedConnection(targetEnvironmentId));
  const matterConfig = useMatterApiConfig(targetEnvironmentId);

  const [serverMacosAvailable, setServerMacosAvailable] = useState<boolean | null>(null);
  const canManageSharedKeys = useEnvironmentScope(targetEnvironmentId, AuthSettingsWriteScope);
  const serverConfig = useEnvironment(targetEnvironmentId)?.serverConfig;
  const sharesVoice = serverConfig?.environment.capabilities.matterSharedVoice === true;
  const speechKeys = serverConfig?.settings?.cloudSpeechCredentials;
  const hasOpenRouterKey = Boolean(speechKeys?.openrouter);
  const hasElevenLabsKey = Boolean(speechKeys?.elevenlabs);
  const macosAvailable = serverMacosAvailable ?? serverConfig?.environment.platform.os === "darwin";
  const voiceModeReady = useVoiceModeReady();
  const nativeRuntime = useNativeVoiceRuntimeExpected();

  // Null until the server answers, so a machine that has its keys never flashes as unset.
  const [savedKeys, setSavedKeys] = useState<VoiceModeKeys | null>(null);
  const [keysUnread, setKeysUnread] = useState(false);
  const elevenlabsAvailable = savedKeys?.elevenlabs ?? false;
  const missingKeys = savedKeys === null ? [] : missingVoiceKeys(savedKeys, nativeRuntime);
  const missingKeyNames = missingKeys.map((provider) => KEY_NAMES[provider]).join(", ");
  const canOpenVoiceMode = voiceModeReady || (savedKeys !== null && missingKeys.length === 0);
  const [elevenlabsKeysDiffer, setElevenlabsKeysDiffer] = useState(false);
  // Setting up walks through the missing keys, one open at a time.
  const [settingUp, setSettingUp] = useState(false);
  const [openKey, setOpenKey] = useState<CredentialProvider | null>(null);
  // Read aloud checks for its key as it mounts, so a key saved here mounts it again.
  const [sharedKeyRevision, setSharedKeyRevision] = useState(0);
  const voiceList = useMatterVoiceList(
    matterConfig,
    va.elevenlabsCustomVoiceId || null,
    String(elevenlabsAvailable),
  );
  const [voiceLibraryOpen, setVoiceLibraryOpen] = useState(false);
  const [customVoiceInput, setCustomVoiceInput] = useState("");
  const [customVoiceError, setCustomVoiceError] = useState("");
  const [savingKey, setSavingKey] = useState<CredentialProvider | null>(null);
  const [testingVoice, setTestingVoice] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [keyError, setKeyError] = useState<{
    readonly provider: CredentialProvider;
    readonly text: string;
  } | null>(null);
  const testAudioRef = useRef<HTMLAudioElement | null>(null);
  const testAudioUrlRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads TTS credential status from the connected server
  useEffect(() => {
    let disposed = false;
    const api = buildVoiceApiConfig(prepared, window.location.origin);
    void fetchVoiceTtsInfo(api)
      .then((info) => {
        if (disposed) return;
        setKeysUnread(!info);
        if (!info) return;
        const keys = voiceModeKeys(info);
        setSavedKeys({
          deepgram: keys.deepgram,
          elevenlabs: keys.elevenlabs || hasElevenLabsKey,
          llm: keys.llm || hasOpenRouterKey,
        });
        setElevenlabsKeysDiffer(info.elevenlabsKeysDiffer === true);
        if (typeof info.macosAvailable === "boolean") {
          setServerMacosAvailable(info.macosAvailable);
        }
        // The phone may have picked the voice on the server; adopt it so the next sync from
        // here doesn't put back the old one.
        const server = info.preferences;
        const local = getIslandSettings().voiceAssistant;
        if (
          server &&
          (server.elevenlabsVoice !== local.elevenlabsVoice ||
            (server.customVoiceId ?? "") !== local.elevenlabsCustomVoiceId ||
            (server.customVoiceName ?? "") !== local.elevenlabsCustomVoiceName)
        ) {
          updateVoiceAssistantSettings({
            elevenlabsVoice: server.elevenlabsVoice,
            elevenlabsCustomVoiceId: server.customVoiceId ?? "",
            elevenlabsCustomVoiceName: server.customVoiceName ?? "",
          });
        }
      })
      .catch(() => {
        if (!disposed) setKeysUnread(true);
      });
    return () => {
      disposed = true;
    };
  }, [prepared, hasElevenLabsKey, hasOpenRouterKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases temporary audio playback object URL on unmount
  useEffect(() => {
    return () => {
      if (testAudioRef.current) {
        testAudioRef.current.pause();
        testAudioRef.current = null;
      }
      if (testAudioUrlRef.current) {
        URL.revokeObjectURL(testAudioUrlRef.current);
        testAudioUrlRef.current = null;
      }
    };
  }, []);

  const updateTtsSettings = (patch: Partial<VoiceAssistantSettings>) => {
    const next = updateVoiceAssistantSettings(patch);
    void syncVoiceTtsPreferencesToServer(
      buildVoiceApiConfig(prepared, window.location.origin),
      next.voiceAssistant,
    );
  };

  /** Picks Matter's voice, which read aloud on ElevenLabs then follows on this device too. */
  const chooseVoice = (patch: Partial<VoiceAssistantSettings>) => {
    updateTtsSettings(patch);
    const { readAloud } = getClientSettings();
    if (
      sharesVoice &&
      readAloud.provider === "elevenlabs" &&
      readAloud.environmentId === targetEnvironmentId &&
      readAloud.voice !== MATTER_READ_ALOUD_VOICE
    )
      void updateClientSettings({ readAloud: { ...readAloud, voice: MATTER_READ_ALOUD_VOICE } });
  };

  const saveKey = async (provider: CredentialProvider, nextKey: string) => {
    if (!prepared) return;
    setSavingKey(provider);
    setKeyError(null);
    const saved = await storeVoiceKey(prepared, provider, nextKey, sharesVoice).catch(() => null);
    setSavingKey(null);
    if (saved === null) {
      setKeyError({
        provider,
        text: gt`Couldn’t save this change. Check your connection and try again.`,
      });
      return;
    }
    const keys = saved.info && voiceModeKeys(saved.info);
    if (keys) setSavedKeys(keys);
    if (saved.info) setElevenlabsKeysDiffer(saved.info.elevenlabsKeysDiffer === true);
    setSharedKeyRevision((revision) => revision + 1);
    setOpenKey(
      settingUp && nextKey && keys ? (missingVoiceKeys(keys, nativeRuntime)[0] ?? null) : null,
    );
    window.dispatchEvent(new Event(VOICE_CREDENTIALS_CHANGED_EVENT));
  };

  const keyRowProps = (provider: CredentialProvider) => ({
    provider,
    added:
      savedKeys === null
        ? null
        : savedKeys[provider === "openrouter" ? ("llm" as const) : provider],
    editable: prepared !== null && (provider === "deepgram" || canManageSharedKeys),
    open: openKey === provider,
    onOpenChange: (open: boolean) => {
      setKeyError(null);
      setOpenKey(open ? provider : null);
    },
    saving: savingKey === provider,
    error: keyError?.provider === provider ? keyError.text : "",
    onSave: (key: string) => void saveKey(provider, key),
  });

  const handleUseCustomVoice = () => {
    const voiceId = customVoiceInput.trim();
    if (!ELEVENLABS_VOICE_ID_PATTERN.test(voiceId)) {
      setCustomVoiceError(gt`That does not look like an ElevenLabs voice ID.`);
      return;
    }
    setCustomVoiceError("");
    setCustomVoiceInput("");
    chooseVoice({ elevenlabsCustomVoiceId: voiceId, elevenlabsCustomVoiceName: "" });
  };

  const handleClearCustomVoice = () => {
    setCustomVoiceError("");
    setCustomVoiceInput("");
    chooseVoice({ elevenlabsCustomVoiceId: "", elevenlabsCustomVoiceName: "" });
  };

  const sliderStyle = (value: number, min: number, max: number): CSSProperties => {
    const ratio = (value - min) / (max - min);
    return {
      "--settings-slider-progress": `${ratio * 100}%`,
      "--settings-slider-fill-offset": `${0.5 - ratio}rem`,
    } as CSSProperties;
  };

  const handleTestVoice = async () => {
    setTestingVoice(true);
    setVoiceError("");
    const outcome = await fetchAndPlayVoicePreview(
      buildVoiceApiConfig(prepared, window.location.origin),
      {
        text: gt`Hey! Voice Mode is ready whenever you want to talk through your threads.`,
        ...buildVoiceSpeakOptions({
          ...va,
          ttsProvider: va.ttsProvider === "off" ? "auto" : va.ttsProvider,
        }),
      },
      testAudioRef,
      testAudioUrlRef,
    );
    setTestingVoice(false);
    if (outcome === "http_error") {
      setVoiceError(gt`Voice preview failed. Check your API key or selected provider.`);
    } else if (outcome === "play_error") {
      setVoiceError(gt`Could not play voice preview.`);
    }
  };

  const activeDefaultMode =
    DEFAULT_MODE_OPTIONS.find((item) => item.value === va.defaultMode) ?? DEFAULT_MODE_OPTIONS[0]!;
  const visibleTtsProviderOptions = TTS_PROVIDER_OPTIONS.filter(
    (option) => option.value !== "macos" || macosAvailable || va.ttsProvider === "macos",
  );
  const activeTtsProvider =
    visibleTtsProviderOptions.find((item) => item.value === va.ttsProvider) ??
    visibleTtsProviderOptions[0]!;

  const showVoicePicker =
    va.ttsProvider === "auto" || va.ttsProvider === "deepgram" || va.ttsProvider === "openai";
  const voiceOptions =
    va.ttsProvider === "openai"
      ? OPENAI_VOICE_OPTIONS.filter((opt) => opt.value !== "")
      : DEEPGRAM_VOICE_OPTIONS.filter((opt) => opt.value !== "");
  const defaultVoiceLabel =
    va.ttsProvider === "openai" ? msg("Coral (warm, default)") : msg("Thalia (warm, default)");
  const matchedVoiceOption = voiceOptions.find((item) => item.value === va.ttsVoice);
  const selectedVoiceValue = matchedVoiceOption ? matchedVoiceOption.value : DEFAULT_VOICE_SENTINEL;
  const selectedVoiceLabel = matchedVoiceOption ? matchedVoiceOption.label : defaultVoiceLabel;

  const showElevenLabsPickers =
    va.ttsProvider === "elevenlabs" || (va.ttsProvider === "auto" && elevenlabsAvailable);
  const activeElevenLabsModel =
    ELEVENLABS_MODEL_OPTIONS.find((item) => item.value === va.elevenlabsModel) ??
    ELEVENLABS_MODEL_OPTIONS[0]!;
  const matchedElevenLabsVoice = ELEVENLABS_VOICE_OPTIONS.find(
    (item) => item.value === va.elevenlabsVoice,
  );
  const accountVoices = (voiceList?.voices ?? []).filter((voice) => voice.source === "account");
  // A voice from the account or the Voice Library speaks in place of the preset.
  const customVoiceName = va.elevenlabsCustomVoiceId
    ? va.elevenlabsCustomVoiceName ||
      voiceList?.voices.find((voice) => voice.id === va.elevenlabsCustomVoiceId)?.name ||
      gt`Custom voice (${{ voiceId: va.elevenlabsCustomVoiceId }})`
    : null;
  const chooseElevenLabsVoice = (value: string) => {
    const preset = ELEVENLABS_VOICE_OPTIONS.some((option) => option.value === value);
    const account = accountVoices.find((voice) => voice.id === value);
    if (preset || (!account && value === va.elevenlabsVoice)) {
      chooseVoice({
        elevenlabsVoice: value,
        elevenlabsCustomVoiceId: "",
        elevenlabsCustomVoiceName: "",
      });
    } else if (account) {
      chooseVoice({
        elevenlabsCustomVoiceId: account.id,
        elevenlabsCustomVoiceName: account.name,
      });
    }
  };

  const testVoiceButton = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={testingVoice || !(elevenlabsAvailable || !showElevenLabsPickers)}
      onClick={() => void handleTestVoice()}
    >
      <Volume2Icon className="size-3.5" />
      {testingVoice ? <T>Playing...</T> : <T>Test voice</T>}
    </Button>
  );

  const feedbackLine = voiceError ? (
    <p role="alert" className="mt-1.5 text-xs text-destructive">
      {voiceError}
    </p>
  ) : null;

  const mac = Boolean(window.desktopBridge?.island) && isMacPlatform(navigator.platform);
  const deepgramKeyRow = (
    <VoiceKeyRow
      {...keyRowProps("deepgram")}
      {...searchableSetting("matter-voice-deepgram-key")}
      description={gt`Hears what you say in Voice Mode.`}
      removeWarning={gt`Voice Mode stops working until you add another key.`}
    />
  );
  const openRouterKeyRow = (
    <VoiceKeyRow
      {...keyRowProps("openrouter")}
      {...searchableSetting("matter-voice-openrouter-key")}
      description={gt`Runs the model that answers you in Voice Mode. Dictation and read aloud on this machine share the key.`}
      removeWarning={gt`Dictation, read aloud and Voice Mode stop using it.`}
    />
  );

  return (
    <>
      <SettingsSection id="matter-voice" title={gt`Speech`}>
        {showElevenLabsPickers ? (
          <>
            <SettingsRow
              {...searchableSetting("matter-voice-elevenlabs-voice")}
              description={gt`Speaks in Voice Mode, and reads replies aloud when read aloud uses ElevenLabs.`}
              resetAction={
                va.elevenlabsVoice !== DEFAULT_VOICE_ASSISTANT_SETTINGS.elevenlabsVoice ||
                va.elevenlabsCustomVoiceId !== "" ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset ElevenLabs voice to default`}
                    onClick={() =>
                      chooseVoice({
                        elevenlabsVoice: DEFAULT_VOICE_ASSISTANT_SETTINGS.elevenlabsVoice,
                        elevenlabsCustomVoiceId: "",
                        elevenlabsCustomVoiceName: "",
                      })
                    }
                  />
                ) : null
              }
              control={
                <div className="flex items-center gap-2">
                  {testVoiceButton}
                  <Select
                    value={va.elevenlabsCustomVoiceId || va.elevenlabsVoice}
                    onValueChange={(value) => {
                      if (value) chooseElevenLabsVoice(value);
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`ElevenLabs voice`}>
                      <SelectValue>
                        {customVoiceName
                          ? customVoiceName
                          : matchedElevenLabsVoice
                            ? messages(matchedElevenLabsVoice.label)
                            : gt`Custom voice (${{ voiceId: va.elevenlabsVoice }})`}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      {customVoiceName &&
                      !accountVoices.some((voice) => voice.id === va.elevenlabsCustomVoiceId) ? (
                        <SelectItem value={va.elevenlabsCustomVoiceId}>
                          {customVoiceName}
                        </SelectItem>
                      ) : null}
                      {matchedElevenLabsVoice ? null : (
                        <SelectItem value={va.elevenlabsVoice}>
                          {gt`Custom voice (${{ voiceId: va.elevenlabsVoice }})`}
                        </SelectItem>
                      )}
                      {ELEVENLABS_VOICE_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {messages(option.label)}
                        </SelectItem>
                      ))}
                      {accountVoices.length > 0 ? (
                        <>
                          <SelectSeparator />
                          <SelectGroup>
                            <SelectGroupLabel>
                              <T>Your voices</T>
                            </SelectGroupLabel>
                            {accountVoices.map((voice) => (
                              <SelectItem key={voice.id} value={voice.id}>
                                {voice.name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </>
                      ) : null}
                    </SelectPopup>
                  </Select>
                </div>
              }
            >
              {voiceList?.library ? (
                <div className="mt-3">
                  {" "}
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setVoiceLibraryOpen(true)}
                  >
                    <T>Browse Voice Library…</T>
                  </Button>
                  <MatterVoiceLibraryDialog
                    open={voiceLibraryOpen}
                    onOpenChange={setVoiceLibraryOpen}
                    config={matterConfig}
                    selectedVoiceId={va.elevenlabsCustomVoiceId || va.elevenlabsVoice}
                    onUse={(voice) =>
                      chooseVoice({
                        elevenlabsCustomVoiceId: voice.id,
                        elevenlabsCustomVoiceName: libraryVoiceLabel(voice),
                      })
                    }
                  />
                </div>
              ) : null}
              {feedbackLine}
            </SettingsRow>
          </>
        ) : showVoicePicker ? (
          <SettingsRow
            {...searchableSetting("matter-voice-elevenlabs-voice")}
            description={
              va.ttsProvider === "openai"
                ? gt`Choose the OpenAI voice used for spoken replies.`
                : gt`Choose the Deepgram Aura-2 voice used for spoken replies.`
            }
            resetAction={
              va.ttsVoice !== DEFAULT_VOICE_ASSISTANT_SETTINGS.ttsVoice ? (
                <SettingResetButton
                  ariaLabel={gt`Reset spoken voice to default`}
                  onClick={() =>
                    updateTtsSettings({ ttsVoice: DEFAULT_VOICE_ASSISTANT_SETTINGS.ttsVoice })
                  }
                />
              ) : null
            }
            control={
              <div className="flex items-center gap-2">
                {testVoiceButton}
                <Select
                  value={selectedVoiceValue}
                  onValueChange={(value) => {
                    if (value === DEFAULT_VOICE_SENTINEL) {
                      updateTtsSettings({ ttsVoice: "" });
                    } else if (value) {
                      updateTtsSettings({ ttsVoice: value });
                    }
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Spoken voice`}>
                    <SelectValue>{messages(selectedVoiceLabel)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    <SelectItem value={DEFAULT_VOICE_SENTINEL}>
                      {messages(defaultVoiceLabel)}
                    </SelectItem>
                    {voiceOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {messages(option.label)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            }
          />
        ) : (
          <SettingsRow
            {...searchableSetting("matter-voice-elevenlabs-voice")}
            description={gt`Set by the speech engine under More Voice Mode settings.`}
            control={
              <span className="text-xs text-muted-foreground">
                {messages(activeTtsProvider.label)}
              </span>
            }
          />
        )}
        <VoiceKeyRow
          {...keyRowProps("elevenlabs")}
          {...searchableSetting("matter-voice-elevenlabs-key")}
          description={
            elevenlabsKeysDiffer
              ? gt`Voice Mode and read aloud each have their own key saved. A new key replaces both.`
              : gt`One key for read aloud, dictation and Voice Mode, kept on this machine.`
          }
          removeWarning={gt`Dictation, read aloud and Voice Mode stop using it.`}
        />
      </SettingsSection>
      <Fragment key={sharedKeyRevision}>{children}</Fragment>
      <SettingsSection id="matter-voice-assistant" title={gt`Voice Mode`}>
        {canOpenVoiceMode || savedKeys === null ? (
          <SettingsRow
            {...searchableSetting("matter-voice-hands-free")}
            description={
              keysUnread && !canOpenVoiceMode
                ? gt`Couldn’t reach the machine Voice Mode runs on. Check its connection.`
                : gt`Talk with Matter hands-free. It hears when you finish, and you can interrupt it.`
            }
            control={
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canOpenVoiceMode}
                onClick={() => setVoiceModeOpen(true)}
              >
                <RadioIcon className="size-3.5" />
                <T>Open Voice Mode</T>
              </Button>
            }
          />
        ) : (
          <SettingsRow
            {...searchableSetting("matter-voice-hands-free")}
            description={
              missingKeys.length === 1
                ? gt({
                    context: "the value is a company, such as Deepgram",
                  })`Needs a key from ${{ provider: missingKeyNames }}. The button then appears in your chats.`
                : gt({
                    context: "the value is a list of companies, such as ElevenLabs, Deepgram",
                  })`Needs a key from each of these: ${{ providers: missingKeyNames }}. The button then appears in your chats.`
            }
            control={
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setSettingUp(true);
                  setOpenKey(missingKeys[0] ?? null);
                }}
              >
                {gt({ context: "verb, goes to the first missing Voice Mode key" })`Set up`}
              </Button>
            }
          />
        )}
        {settingUp ? (
          <>
            {deepgramKeyRow}
            {nativeRuntime ? openRouterKeyRow : null}
          </>
        ) : null}
        <AdvancedSettings label={gt`More Voice Mode settings`} targetIds={FOLDED_VOICE_SETTINGS}>
          {globalVoice}
          <AdvancedGroup title={gt`Look`}>
            <SettingsRow
              {...searchableSetting("matter-voice-orb-style")}
              devicePreference
              description={gt`What Voice Mode draws above the composer and on its floating card.`}
              resetAction={
                settings.voiceOrbStyle !== ISLAND_DEFAULTS.voiceOrbStyle ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset Voice Mode visual to default`}
                    onClick={() =>
                      updateIslandSettings({ voiceOrbStyle: ISLAND_DEFAULTS.voiceOrbStyle })
                    }
                  />
                ) : null
              }
              control={
                <Select
                  value={settings.voiceOrbStyle}
                  onValueChange={(value) => {
                    if (isVoiceOrbStyle(value)) updateIslandSettings({ voiceOrbStyle: value });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Voice Mode visual`}>
                    <SelectValue>
                      {messages(VOICE_ORB_VISUALS[settings.voiceOrbStyle].label)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {VOICE_ORB_STYLES.map((style) => (
                      <SelectItem key={style} value={style}>
                        {messages(VOICE_ORB_VISUALS[style].label)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
            {mac ? (
              <SettingsRow
                {...searchableSetting("matter-voice-overlay")}
                devicePreference
                description={
                  settings.enabled
                    ? gt`While you work in another app, Voice Mode floats as a card, or stays in the notch.`
                    : gt`Matter Island is off, so Voice Mode floats as a card over other apps.`
                }
                resetAction={
                  settings.enabled && settings.voiceOverlay !== ISLAND_DEFAULTS.voiceOverlay ? (
                    <SettingResetButton
                      ariaLabel={gt`Reset Voice Mode over other apps to default`}
                      onClick={() =>
                        updateIslandSettings({ voiceOverlay: ISLAND_DEFAULTS.voiceOverlay })
                      }
                    />
                  ) : null
                }
                control={
                  <Select
                    value={settings.enabled ? settings.voiceOverlay : "orb"}
                    disabled={!settings.enabled}
                    onValueChange={(value) => {
                      if (value === "orb" || value === "island") {
                        updateIslandSettings({ voiceOverlay: value });
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Voice Mode over other apps`}>
                      <SelectValue>
                        {messages(
                          (
                            VOICE_OVERLAY_OPTIONS.find(
                              (option) =>
                                option.value === (settings.enabled ? settings.voiceOverlay : "orb"),
                            ) ?? VOICE_OVERLAY_OPTIONS[0]!
                          ).label,
                        )}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      {VOICE_OVERLAY_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          <span className="flex flex-col">
                            <span>{messages(option.label)}</span>
                            <span className="text-xs text-muted-foreground">
                              {messages(option.hint)}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                }
              />
            ) : null}
          </AdvancedGroup>
          <AdvancedGroup title={gt`Conversation`}>
            <SettingsRow
              {...searchableSetting("matter-voice-default-mode")}
              devicePreference
              description={gt`Where your words go: to the right chat, always to the assistant, or straight into the open chat.`}
              resetAction={
                va.defaultMode !== DEFAULT_VOICE_ASSISTANT_SETTINGS.defaultMode ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset default voice routing to default`}
                    onClick={() =>
                      updateVoiceAssistantSettings({
                        defaultMode: DEFAULT_VOICE_ASSISTANT_SETTINGS.defaultMode,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Select
                  value={va.defaultMode}
                  onValueChange={(value) => {
                    if (value === "smart" || value === "assistant" || value === "dictation") {
                      updateVoiceAssistantSettings({ defaultMode: value });
                    }
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Default voice routing`}>
                    <SelectValue>{messages(activeDefaultMode.label)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {DEFAULT_MODE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        <span className="flex flex-col">
                          <span>{messages(option.label)}</span>
                          <span className="text-xs text-muted-foreground">
                            {messages(option.hint)}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />{" "}
            <SettingsRow
              {...searchableSetting("matter-voice-silence-timeout")}
              devicePreference
              resetAction={
                va.silenceTimeoutMs !== DEFAULT_VOICE_ASSISTANT_SETTINGS.silenceTimeoutMs ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset pause before replying to default`}
                    onClick={() =>
                      updateVoiceAssistantSettings({
                        silenceTimeoutMs: DEFAULT_VOICE_ASSISTANT_SETTINGS.silenceTimeoutMs,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Select
                  value={
                    va.silenceTimeoutMs === 1200
                      ? "1200"
                      : va.silenceTimeoutMs >= 2500
                        ? "2500"
                        : "1700"
                  }
                  onValueChange={(value) => {
                    if (value) updateVoiceAssistantSettings({ silenceTimeoutMs: Number(value) });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Pause before replying`}>
                    <SelectValue>
                      {va.silenceTimeoutMs === 1200
                        ? gt`Fast · 1.2 s`
                        : va.silenceTimeoutMs >= 2500
                          ? gt`Patient · 2.5 s`
                          : gt`Balanced · 1.7 s`}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end">
                    <SelectItem value="1200">{gt`Fast · 1.2 s`}</SelectItem>
                    <SelectItem value="1700">{gt`Balanced · 1.7 s`}</SelectItem>
                    <SelectItem value="2500">{gt`Patient · 2.5 s`}</SelectItem>
                  </SelectPopup>
                </Select>
              }
            />{" "}
            <SettingsRow
              {...searchableSetting("matter-voice-barge-in")}
              devicePreference
              description={gt`Matter stops speaking when you start talking.`}
              resetAction={
                va.bargeInEnabled !== DEFAULT_VOICE_ASSISTANT_SETTINGS.bargeInEnabled ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset interrupt by speaking to default`}
                    onClick={() =>
                      updateVoiceAssistantSettings({
                        bargeInEnabled: DEFAULT_VOICE_ASSISTANT_SETTINGS.bargeInEnabled,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Switch
                  checked={va.bargeInEnabled}
                  onCheckedChange={(checked) =>
                    updateVoiceAssistantSettings({ bargeInEnabled: checked })
                  }
                  aria-label={gt`Interrupt by speaking`}
                />
              }
            />{" "}
            <SettingsRow
              {...searchableSetting("matter-voice-speak-replies")}
              devicePreference
              description={gt`Say the assistant’s answers in Voice Mode out loud.`}
              resetAction={
                va.speakReplies !== DEFAULT_VOICE_ASSISTANT_SETTINGS.speakReplies ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset speak assistant replies to default`}
                    onClick={() =>
                      updateVoiceAssistantSettings({
                        speakReplies: DEFAULT_VOICE_ASSISTANT_SETTINGS.speakReplies,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Switch
                  checked={va.speakReplies}
                  onCheckedChange={(checked) =>
                    updateVoiceAssistantSettings({ speakReplies: checked })
                  }
                  aria-label={gt`Speak assistant replies`}
                />
              }
            />{" "}
            <SettingsRow
              {...searchableSetting("matter-voice-sound-cues")}
              devicePreference
              description={gt`A short sound when dictation or Voice Mode starts and stops.`}
              resetAction={
                va.soundCuesEnabled !== DEFAULT_VOICE_ASSISTANT_SETTINGS.soundCuesEnabled ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset voice sound cues to default`}
                    onClick={() =>
                      updateVoiceAssistantSettings({
                        soundCuesEnabled: DEFAULT_VOICE_ASSISTANT_SETTINGS.soundCuesEnabled,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Switch
                  checked={va.soundCuesEnabled}
                  onCheckedChange={(checked) =>
                    updateVoiceAssistantSettings({ soundCuesEnabled: checked })
                  }
                  aria-label={gt`Voice and dictation sound cues`}
                />
              }
            />
            {va.soundCuesEnabled ? (
              <SettingsRow
                {...searchableSetting("matter-voice-thinking-pulse")}
                devicePreference
                description={gt`Play a single subtle muted pulse when your turn finishes and Matter starts thinking.`}
                resetAction={
                  va.thinkingCueEnabled !== DEFAULT_VOICE_ASSISTANT_SETTINGS.thinkingCueEnabled ? (
                    <SettingResetButton
                      ariaLabel={gt`Reset Voice Mode thinking pulse to default`}
                      onClick={() =>
                        updateVoiceAssistantSettings({
                          thinkingCueEnabled: DEFAULT_VOICE_ASSISTANT_SETTINGS.thinkingCueEnabled,
                        })
                      }
                    />
                  ) : null
                }
                control={
                  <Switch
                    checked={va.thinkingCueEnabled}
                    onCheckedChange={(checked) =>
                      updateVoiceAssistantSettings({ thinkingCueEnabled: checked })
                    }
                    aria-label={gt`Voice Mode thinking pulse`}
                  />
                }
              />
            ) : null}
          </AdvancedGroup>
          <AdvancedGroup title={gt`Spoken updates`}>
            <SettingsRow
              {...searchableSetting("matter-voice-proactive-briefings")}
              devicePreference
              description={gt`Voice Mode tells you when a chat finishes, fails or needs you.`}
              resetAction={
                va.proactiveBriefings !== DEFAULT_VOICE_ASSISTANT_SETTINGS.proactiveBriefings ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset proactive spoken briefings to default`}
                    onClick={() =>
                      updateVoiceAssistantSettings({
                        proactiveBriefings: DEFAULT_VOICE_ASSISTANT_SETTINGS.proactiveBriefings,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Switch
                  checked={va.proactiveBriefings}
                  onCheckedChange={(checked) =>
                    updateVoiceAssistantSettings({ proactiveBriefings: checked })
                  }
                  aria-label={gt`Proactive spoken briefings`}
                />
              }
            />
            {va.proactiveBriefings ? (
              <>
                <SettingsRow
                  {...searchableSetting("matter-voice-announce-approvals")}
                  devicePreference
                  description={gt`Say what an agent asks or wants to do. You decide on its card.`}
                  resetAction={
                    va.announceApprovals !== DEFAULT_VOICE_ASSISTANT_SETTINGS.announceApprovals ||
                    va.announceQuestions !== DEFAULT_VOICE_ASSISTANT_SETTINGS.announceQuestions ? (
                      <SettingResetButton
                        ariaLabel={gt`Reset announce approvals and questions to default`}
                        onClick={() =>
                          updateVoiceAssistantSettings({
                            announceApprovals: DEFAULT_VOICE_ASSISTANT_SETTINGS.announceApprovals,
                            announceQuestions: DEFAULT_VOICE_ASSISTANT_SETTINGS.announceQuestions,
                          })
                        }
                      />
                    ) : null
                  }
                  control={
                    <Switch
                      checked={va.announceApprovals && va.announceQuestions}
                      onCheckedChange={(checked) =>
                        updateVoiceAssistantSettings({
                          announceApprovals: checked,
                          announceQuestions: checked,
                        })
                      }
                      aria-label={gt`Announce approvals and questions`}
                    />
                  }
                />{" "}
                <SettingsRow
                  {...searchableSetting("matter-voice-announce-completions")}
                  devicePreference
                  description={gt`Sum up a finished or failed chat in a sentence or two, never its code.`}
                  resetAction={
                    va.announceCompletions !==
                      DEFAULT_VOICE_ASSISTANT_SETTINGS.announceCompletions ||
                    va.announceFailures !== DEFAULT_VOICE_ASSISTANT_SETTINGS.announceFailures ? (
                      <SettingResetButton
                        ariaLabel={gt`Reset announce completions and errors to default`}
                        onClick={() =>
                          updateVoiceAssistantSettings({
                            announceCompletions:
                              DEFAULT_VOICE_ASSISTANT_SETTINGS.announceCompletions,
                            announceFailures: DEFAULT_VOICE_ASSISTANT_SETTINGS.announceFailures,
                          })
                        }
                      />
                    ) : null
                  }
                  control={
                    <Switch
                      checked={va.announceCompletions && va.announceFailures}
                      onCheckedChange={(checked) =>
                        updateVoiceAssistantSettings({
                          announceCompletions: checked,
                          announceFailures: checked,
                        })
                      }
                      aria-label={gt`Announce completions and errors`}
                    />
                  }
                />
              </>
            ) : null}
          </AdvancedGroup>
          <AdvancedGroup
            title={gt({ context: "the speaker voice used to read text aloud" })`Voice`}
          >
            <SettingsRow
              {...searchableSetting("matter-voice-tts-provider")}
              description={
                macosAvailable
                  ? gt`The voice service Voice Mode uses here and on your iPhone. Auto picks the first one with a key, or your Mac’s own voice if none has one.`
                  : gt`The voice service Voice Mode uses here and on your iPhone. Auto picks the first one with a key.`
              }
              resetAction={
                va.ttsProvider !== DEFAULT_VOICE_ASSISTANT_SETTINGS.ttsProvider ? (
                  <SettingResetButton
                    ariaLabel={gt`Reset spoken voice provider to default`}
                    onClick={() =>
                      updateTtsSettings({
                        ttsProvider: DEFAULT_VOICE_ASSISTANT_SETTINGS.ttsProvider,
                      })
                    }
                  />
                ) : null
              }
              control={
                <div className="flex items-center gap-2">
                  <Select
                    value={va.ttsProvider}
                    onValueChange={(value) => {
                      if (value) {
                        updateTtsSettings({ ttsProvider: value as VoiceTtsProvider });
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Spoken voice provider`}>
                      <SelectValue>{messages(activeTtsProvider.label)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      {visibleTtsProviderOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {messages(option.label)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              }
            />
            {showElevenLabsPickers ? (
              <>
                <SettingsRow
                  {...searchableSetting("matter-voice-elevenlabs-model")}
                  description={gt`Eleven v4 Turbo balances latency, cost, and natural prosody.`}
                  resetAction={
                    va.elevenlabsModel !== DEFAULT_VOICE_ASSISTANT_SETTINGS.elevenlabsModel ? (
                      <SettingResetButton
                        ariaLabel={gt`Reset ElevenLabs model to default`}
                        onClick={() =>
                          updateTtsSettings({
                            elevenlabsModel: DEFAULT_VOICE_ASSISTANT_SETTINGS.elevenlabsModel,
                          })
                        }
                      />
                    ) : null
                  }
                  control={
                    <Select
                      value={activeElevenLabsModel.value}
                      onValueChange={(value) => {
                        const option = ELEVENLABS_MODEL_OPTIONS.find(
                          (item) => item.value === value,
                        );
                        if (option) updateTtsSettings({ elevenlabsModel: option.value });
                      }}
                    >
                      <SelectTrigger size="sm" aria-label={gt`ElevenLabs model`}>
                        <SelectValue>{messages(activeElevenLabsModel.label)}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup align="end" alignItemWithTrigger={false}>
                        {ELEVENLABS_MODEL_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {messages(option.label)}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  }
                />
                <SettingsRow
                  {...searchableSetting("matter-voice-custom-id")}
                  description={gt`An ElevenLabs voice by its ID, in place of the one picked above.`}
                >
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {" "}
                    <Input
                      size="sm"
                      className="min-w-0 flex-1"
                      value={customVoiceInput}
                      onChange={(event) => setCustomVoiceInput(event.target.value)}
                      placeholder={gt`Paste a voice ID`}
                      autoComplete="off"
                      spellCheck={false}
                      aria-label={gt`Custom ElevenLabs voice ID`}
                    />
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={customVoiceInput.trim().length === 0}
                      onClick={handleUseCustomVoice}
                    >
                      <T>Use voice</T>
                    </Button>
                    {va.elevenlabsCustomVoiceId ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={handleClearCustomVoice}
                      >
                        <T>Use preset</T>
                      </Button>
                    ) : null}
                  </div>
                  {customVoiceError ? (
                    <p role="alert" className="mt-1.5 text-xs text-destructive">
                      {customVoiceError}
                    </p>
                  ) : null}
                </SettingsRow>{" "}
                <SettingsRow
                  {...searchableSetting("matter-voice-elevenlabs-stability")}
                  description={gt`Lower values sound more expressive; higher values sound steadier.`}
                  resetAction={
                    va.elevenlabsStability !== DEFAULT_ELEVENLABS_VOICE_SETTINGS.stability ? (
                      <SettingResetButton
                        ariaLabel={gt`Reset voice stability to default`}
                        onClick={() =>
                          updateTtsSettings({
                            elevenlabsStability: DEFAULT_ELEVENLABS_VOICE_SETTINGS.stability,
                          })
                        }
                      />
                    ) : null
                  }
                  control={
                    <div className="flex w-full items-center gap-3 sm:w-52">
                      <output
                        className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                        htmlFor="elevenlabs-stability"
                      >
                        {va.elevenlabsStability.toFixed(2)}
                      </output>
                      <input
                        id="elevenlabs-stability"
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={va.elevenlabsStability}
                        style={sliderStyle(va.elevenlabsStability, 0, 1)}
                        className="settings-slider min-w-0 flex-1"
                        aria-label={gt`ElevenLabs voice stability`}
                        onChange={(event) =>
                          updateTtsSettings({
                            elevenlabsStability: Number(event.currentTarget.value),
                          })
                        }
                      />
                    </div>
                  }
                />{" "}
                <SettingsRow
                  {...searchableSetting("matter-voice-elevenlabs-similarity")}
                  description={gt`Controls how closely the output matches the original voice.`}
                  resetAction={
                    va.elevenlabsSimilarityBoost !==
                    DEFAULT_ELEVENLABS_VOICE_SETTINGS.similarityBoost ? (
                      <SettingResetButton
                        ariaLabel={gt`Reset similarity boost to default`}
                        onClick={() =>
                          updateTtsSettings({
                            elevenlabsSimilarityBoost:
                              DEFAULT_ELEVENLABS_VOICE_SETTINGS.similarityBoost,
                          })
                        }
                      />
                    ) : null
                  }
                  control={
                    <div className="flex w-full items-center gap-3 sm:w-52">
                      <output
                        className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                        htmlFor="elevenlabs-similarity"
                      >
                        {va.elevenlabsSimilarityBoost.toFixed(2)}
                      </output>
                      <input
                        id="elevenlabs-similarity"
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={va.elevenlabsSimilarityBoost}
                        style={sliderStyle(va.elevenlabsSimilarityBoost, 0, 1)}
                        className="settings-slider min-w-0 flex-1"
                        aria-label={gt`ElevenLabs similarity boost`}
                        onChange={(event) =>
                          updateTtsSettings({
                            elevenlabsSimilarityBoost: Number(event.currentTarget.value),
                          })
                        }
                      />
                    </div>
                  }
                />{" "}
                <SettingsRow
                  {...searchableSetting("matter-voice-elevenlabs-style")}
                  description={gt`Amplifies vocal expressiveness and cadence.`}
                  resetAction={
                    va.elevenlabsStyle !== DEFAULT_ELEVENLABS_VOICE_SETTINGS.style ? (
                      <SettingResetButton
                        ariaLabel={gt`Reset voice style to default`}
                        onClick={() =>
                          updateTtsSettings({
                            elevenlabsStyle: DEFAULT_ELEVENLABS_VOICE_SETTINGS.style,
                          })
                        }
                      />
                    ) : null
                  }
                  control={
                    <div className="flex w-full items-center gap-3 sm:w-52">
                      <output
                        className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                        htmlFor="elevenlabs-style"
                      >
                        {va.elevenlabsStyle.toFixed(2)}
                      </output>
                      <input
                        id="elevenlabs-style"
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={va.elevenlabsStyle}
                        style={sliderStyle(va.elevenlabsStyle, 0, 1)}
                        className="settings-slider min-w-0 flex-1"
                        aria-label={gt`ElevenLabs style and emotion`}
                        onChange={(event) =>
                          updateTtsSettings({ elevenlabsStyle: Number(event.currentTarget.value) })
                        }
                      />
                    </div>
                  }
                />{" "}
                <SettingsRow
                  {...searchableSetting("matter-voice-elevenlabs-speed")}
                  description={gt`Adjust speaking pace for ElevenLabs on Mac and iPhone.`}
                  resetAction={
                    va.elevenlabsSpeed !== DEFAULT_ELEVENLABS_VOICE_SETTINGS.speed ? (
                      <SettingResetButton
                        ariaLabel={gt`Reset voice speed to default`}
                        onClick={() =>
                          updateTtsSettings({
                            elevenlabsSpeed: DEFAULT_ELEVENLABS_VOICE_SETTINGS.speed,
                          })
                        }
                      />
                    ) : null
                  }
                  control={
                    <div className="flex w-full items-center gap-3 sm:w-52">
                      <output
                        className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground"
                        htmlFor="elevenlabs-speed"
                      >
                        {`${va.elevenlabsSpeed.toFixed(2)}×`}
                      </output>
                      <input
                        id="elevenlabs-speed"
                        type="range"
                        min={0.7}
                        max={1.2}
                        step={0.05}
                        value={va.elevenlabsSpeed}
                        style={sliderStyle(va.elevenlabsSpeed, 0.7, 1.2)}
                        className="settings-slider min-w-0 flex-1"
                        aria-label={gt`ElevenLabs voice speed`}
                        onChange={(event) =>
                          updateTtsSettings({ elevenlabsSpeed: Number(event.currentTarget.value) })
                        }
                      />
                    </div>
                  }
                />{" "}
                <SettingsRow
                  {...searchableSetting("matter-voice-elevenlabs-speaker-boost")}
                  description={gt`Enhances vocal clarity and presence over speakers or headphones.`}
                  resetAction={
                    va.elevenlabsUseSpeakerBoost !==
                    DEFAULT_VOICE_ASSISTANT_SETTINGS.elevenlabsUseSpeakerBoost ? (
                      <SettingResetButton
                        ariaLabel={gt`Reset speaker boost to default`}
                        onClick={() =>
                          updateTtsSettings({
                            elevenlabsUseSpeakerBoost:
                              DEFAULT_VOICE_ASSISTANT_SETTINGS.elevenlabsUseSpeakerBoost,
                          })
                        }
                      />
                    ) : null
                  }
                  control={
                    <Switch
                      checked={va.elevenlabsUseSpeakerBoost}
                      onCheckedChange={(checked) =>
                        updateTtsSettings({ elevenlabsUseSpeakerBoost: checked })
                      }
                      aria-label={gt`ElevenLabs speaker boost`}
                    />
                  }
                />
              </>
            ) : null}
          </AdvancedGroup>
          {settingUp && nativeRuntime ? null : (
            <AdvancedGroup title={gt`Keys`}>
              {settingUp ? null : deepgramKeyRow}
              {openRouterKeyRow}
            </AdvancedGroup>
          )}
        </AdvancedSettings>
      </SettingsSection>
    </>
  );
}
