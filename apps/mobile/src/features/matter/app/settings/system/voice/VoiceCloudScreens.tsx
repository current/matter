import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  configuredSecretSources,
  secretRequestReference,
} from "@t3tools/client-runtime/secret-request";
import { hasFeatureFlag } from "@t3tools/client-runtime/state/server";
import { setCloudSpeechKey } from "@t3tools/client-runtime/voice-input";
import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  CLOUD_SPEECH_LABELS,
  CLOUD_SPEECH_PROVIDER_NAMES,
  CloudSpeechApiKey,
  CloudSpeechModelId,
  CloudSpeechProvider,
  type EnvironmentId,
  isSecretReference,
  type SecretProviderId,
  type SettingsSecretValue,
  type VoiceTranscriptionDestination,
} from "@t3tools/contracts";
import { cloudSpeechDisclosure } from "@t3tools/shared/speechCopy";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import { ProviderIcon } from "../../../../../../components/ProviderIcon";
import * as Dialog from "../../../../../../components/ui/Dialog";
import {
  useEnvironments,
  type EnvironmentPresentation,
} from "../../../../../../state/environments";
import { useEnvironmentScope } from "../../../../../../state/session";
import {
  chooseVoiceDestination,
  cloudVoiceConnectionAtom,
  cloudVoiceKeysAtom,
  cloudVoiceModelsAtom,
  pendingCloudVoiceChoice,
  runSpeech,
  voiceGrantAtom,
} from "../../../../../voice-input/voiceDestination";
import {
  useMatterNavigation,
  useMatterRoute,
  type SettingsStackParamList,
} from "../../../navigation/matterRoutes";
import { successHaptic } from "../../../ui/haptics";
import { MEmptyState } from "../../../ui/MEmptyState";
import { MRow, MSection } from "../../../ui/MList";
import { MGroupedScreen } from "../../../ui/MScreen";
import { MSymbol } from "../../../ui/MSymbol";
import { MatterColors, MatterSpace } from "../../../ui/tokens";
import { MCheckRow, MMenuRow } from "../../kit/MSettingsRows";

type CloudDestination = Extract<VoiceTranscriptionDestination, { kind: "cloud" }>;
const isApiKey = Schema.is(CloudSpeechApiKey);
const isModelId = Schema.is(CloudSpeechModelId);
const MODEL_ROWS = 6;
const LITERAL_SOURCE = "";

function useCloudEnvironment(environmentId: EnvironmentId) {
  const { environments } = useEnvironments();
  const grant = useAtomValue(voiceGrantAtom);
  const environment = environments.find((candidate) => candidate.environmentId === environmentId);
  const destination = grant?.destination;
  const active: CloudDestination | null =
    destination?.kind === "cloud" && destination.environmentId === environmentId
      ? destination
      : null;
  return { environment, active };
}

function enableChoice(commit: () => void, gt: ReturnType<typeof useGT>) {
  try {
    commit();
    successHaptic();
  } catch {
    Dialog.alert(
      gt("Could not enable cloud dictation"),
      gt("Check device storage and choose the provider again."),
    );
  }
}

function providerGlyph(provider: CloudSpeechProvider) {
  return provider === "openai" ? "codex" : provider === "xai" ? "grok" : provider;
}

/** A machine's cloud transcription providers: which has a key, which one dictation uses. */
export function VoiceCloudScreen() {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const route = useMatterRoute<SettingsStackParamList, "VoiceCloud">();
  const id = route.params.environmentId as EnvironmentId;
  const { environment, active } = useCloudEnvironment(id);
  const connection = useAtomValue(cloudVoiceConnectionAtom(id));
  const keys = useAtomValue(cloudVoiceKeysAtom(id));
  const reload = useAtomRefresh(cloudVoiceKeysAtom(id));
  const canManage = useEnvironmentScope(id, AuthSettingsWriteScope);

  if (!environment) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="desktopcomputer.trianglebadge.exclamationmark"
          title={gt("Machine Not Found")}
          description={gt("This machine is no longer paired.")}
        />
      </MGroupedScreen>
    );
  }
  if (!connection || !AsyncResult.isSuccess(keys) || !keys.value) {
    return (
      <MGroupedScreen>
        <MSection>
          <MRow
            title={
              !connection
                ? gt("Machine not connected")
                : keys._tag === "Failure"
                  ? gt("Could not load keys")
                  : gt("Checking API keys…")
            }
            accessory={connection && keys._tag !== "Failure" ? "spinner" : "none"}
          />
          {connection && keys._tag === "Failure" ? (
            <MRow title={gt("Try Again")} action accessory="none" onPress={reload} />
          ) : null}
        </MSection>
      </MGroupedScreen>
    );
  }
  const saved = keys.value;
  const open = (provider: CloudSpeechProvider, enable: boolean) =>
    navigation.navigate("VoiceCloudProvider", { environmentId: id, provider, enable });
  return (
    <MGroupedScreen>
      <MSection
        iconInset
        footer={gt("Audio is sent through {environment} using its API key.", {
          environment: environment.label,
        })}
      >
        {CloudSpeechProvider.literals.map((provider) => {
          const label = CLOUD_SPEECH_LABELS[provider];
          const routed = provider === "openrouter";
          const key = saved[provider];
          const isActive = active?.provider === provider;
          const activeModel = active?.provider === "openrouter" ? active.model : undefined;
          return (
            <MCheckRow
              key={provider}
              title={label}
              leading={
                <View style={styles.providerIcon}>
                  <ProviderIcon provider={providerGlyph(provider)} size={22} />
                </View>
              }
              checked={isActive}
              disabled={key === undefined || (!key && !canManage)}
              subtitle={
                key === undefined
                  ? gt("Update the machine to use this provider")
                  : isActive && routed
                    ? activeModel
                    : key
                      ? routed
                        ? gt("API key saved · choose a model to use it")
                        : gt("API key saved")
                      : canManage
                        ? gt("Add an API key to use this provider")
                        : gt("Ask an administrator of this machine to add an API key")
              }
              onPress={() => {
                if (routed) return open(provider, true);
                if (!key) return open(provider, true);
                Dialog.confirm({
                  title: gt("Use {provider} for dictation?", { provider: label }),
                  message: gt("{disclosure} Select This device to stop sharing.", {
                    disclosure: cloudSpeechDisclosure(provider, environment.label, messages),
                  }),
                  confirmText: gt("Use {provider}", { provider: label }),
                  onConfirm: () => enableChoice(pendingCloudVoiceChoice(id, provider), gt),
                });
              }}
            />
          );
        })}
      </MSection>
      {active && (active.provider === "openrouter" || (canManage && saved[active.provider])) ? (
        <MSection>
          <MRow
            title={
              active.provider !== "openrouter"
                ? gt("Manage {provider} Key", { provider: CLOUD_SPEECH_LABELS[active.provider] })
                : canManage
                  ? gt("Change Model or Key")
                  : gt("Change Model")
            }
            onPress={() => open(active.provider, false)}
          />
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

/** One provider: its API key on the machine and, for OpenRouter, the model this device uses. */
export function VoiceCloudProviderScreen() {
  const gt = useGT();
  const route = useMatterRoute<SettingsStackParamList, "VoiceCloudProvider">();
  const id = route.params.environmentId as EnvironmentId;
  const { environment, active } = useCloudEnvironment(id);
  if (!environment) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="desktopcomputer.trianglebadge.exclamationmark"
          title={gt("Machine Not Found")}
          description={gt("This machine is no longer paired.")}
        />
      </MGroupedScreen>
    );
  }
  return (
    <ProviderEditor
      environment={environment}
      active={active}
      provider={route.params.provider}
      enable={route.params.enable}
    />
  );
}

function ProviderEditor(props: {
  readonly environment: EnvironmentPresentation;
  readonly active: CloudDestination | null;
  readonly provider: CloudSpeechProvider;
  readonly enable: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const { environment, active, provider } = props;
  const id = environment.environmentId;
  const connection = useAtomValue(cloudVoiceConnectionAtom(id));
  const keys = useAtomValue(cloudVoiceKeysAtom(id));
  const reload = useAtomRefresh(cloudVoiceKeysAtom(id));
  const canManage = useEnvironmentScope(id, AuthSettingsWriteScope);
  const canUseReferences = useEnvironmentScope(id, AuthProvidersManageScope);
  const routed = provider === "openrouter";
  const catalogAtom = cloudVoiceModelsAtom(routed ? id : null);
  const models = useAtomValue(catalogAtom);
  const reloadModels = useAtomRefresh(catalogAtom);
  const sources =
    canUseReferences &&
    hasFeatureFlag(environment.serverConfig, "secretProviders") &&
    environment.serverConfig?.secretReferences
      ? configuredSecretSources(environment.serverConfig.settings.secretProviders, messages)
      : [];
  const original = environment.serverConfig?.settings.cloudSpeechCredentials?.[provider];
  const storedReference =
    isSecretReference(original) && sources.some((candidate) => candidate.id === original.provider)
      ? original
      : null;
  const activeModel = active?.provider === "openrouter" ? active.model : undefined;
  const [sourceId, setSourceId] = useState<SecretProviderId | null>(
    storedReference?.provider ?? null,
  );
  const [draft, setDraft] = useState(storedReference?.reference ?? "");
  const [model, setModel] = useState<string>(routed ? (activeModel ?? "") : "");
  const [saving, setSaving] = useState(false);
  const source = sources.find((candidate) => candidate.id === sourceId);
  const credential =
    sourceId !== null
      ? source && secretRequestReference(source, draft)
      : isApiKey(draft.trim())
        ? draft.trim()
        : undefined;
  const label = CLOUD_SPEECH_LABELS[provider];
  const company = CLOUD_SPEECH_PROVIDER_NAMES[provider];
  const disclosure = cloudSpeechDisclosure(provider, environment.label, messages);
  const saved = AsyncResult.isSuccess(keys) ? keys.value : null;
  const key = saved?.[provider];
  const isActive = active?.provider === provider;
  const catalog = AsyncResult.isSuccess(models) ? (models.value?.models ?? null) : null;

  const changeKey = async (value: SettingsSecretValue | null, chosen?: CloudSpeechModelId) => {
    if (!connection || !canManage || saving) return;
    const commit =
      value !== null && (props.enable || (chosen !== undefined && chosen !== activeModel))
        ? pendingCloudVoiceChoice(id, provider, chosen)
        : null;
    setSaving(true);
    try {
      await runSpeech(setCloudSpeechKey(connection, provider, value));
    } catch {
      setSaving(false);
      Dialog.alert(
        gt("Could not update the API key"),
        gt("Check the machine's connection and your settings permissions."),
      );
      return;
    }
    setSaving(false);
    if (commit) enableChoice(commit, gt);
    reload();
    navigation.goBack();
  };

  if (!saved || !connection) {
    return (
      <MGroupedScreen>
        <MSection>
          <MRow
            title={
              !connection
                ? gt("Machine not connected")
                : keys._tag === "Failure"
                  ? gt("Could not load keys")
                  : gt("Checking API keys…")
            }
            accessory={connection && keys._tag !== "Failure" ? "spinner" : "none"}
          />
          {connection && keys._tag === "Failure" ? (
            <MRow title={gt("Try Again")} action accessory="none" onPress={reload} />
          ) : null}
        </MSection>
      </MGroupedScreen>
    );
  }

  const modelChosen = isModelId(model) && (catalog?.some((entry) => entry.id === model) ?? false);
  const modelChanged = model !== (activeModel ?? "");
  const keyChanged =
    credential !== undefined &&
    !(
      isSecretReference(credential) &&
      isSecretReference(original) &&
      original.provider === credential.provider &&
      original.reference === credential.reference
    );
  const routedReady =
    modelChosen &&
    (draft.trim() ? credential !== undefined : Boolean(key)) &&
    (!isActive || modelChanged || keyChanged);
  const saveRouted = () => {
    if (!routedReady || !isModelId(model)) return;
    if (credential !== undefined && keyChanged) return void changeKey(credential, model);
    // Model-only changes never write to the machine.
    if (!isActive || modelChanged)
      enableChoice(() => chooseVoiceDestination(id, provider, model), gt);
    navigation.goBack();
  };
  const submit = () => {
    if (routed) saveRouted();
    else if (credential) void changeKey(credential);
  };
  const keyFooter =
    draft && !credential
      ? (source?.invalidReferenceMessage ?? gt("Enter a valid API key."))
      : routed
        ? key && !credential
          ? gt(
              "Uses the API key saved on this machine. The model choice applies only to this device.",
            )
          : gt("Anyone with dictation access to {environment} can bill this key.", {
              environment: environment.label,
            })
        : props.enable
          ? gt("Anyone with dictation access to {environment} can bill this key.", {
              environment: environment.label,
            })
          : gt(
              "Updates the {company} key on {environment}. Your dictation destination stays the same.",
              { company, environment: environment.label },
            );

  return (
    <MGroupedScreen keyboard>
      <MSection footer={disclosure}>
        <MRow
          leading={
            <View style={styles.providerIcon}>
              <ProviderIcon provider={providerGlyph(provider)} size={22} />
            </View>
          }
          title={company}
          value={isActive ? gt("In Use") : key ? gt("Key Saved") : gt("No Key")}
        />
      </MSection>
      {routed ? (
        catalog ? (
          <ModelPicker
            models={catalog}
            value={model}
            current={activeModel}
            disabled={saving}
            onChange={setModel}
          />
        ) : (
          <MSection header={gt("Model")}>
            <MRow
              title={
                AsyncResult.isFailure(models)
                  ? gt("Could not load models")
                  : gt("Loading transcription models…")
              }
              accessory={AsyncResult.isFailure(models) ? "none" : "spinner"}
            />
            {AsyncResult.isFailure(models) ? (
              <MRow title={gt("Try Again")} action accessory="none" onPress={reloadModels} />
            ) : null}
          </MSection>
        )
      ) : null}
      {canManage ? (
        <MSection header={gt("API Key")} footer={keyFooter}>
          {sources.length > 0 ? (
            <MMenuRow
              title={gt("Source")}
              choices={[
                {
                  value: LITERAL_SOURCE,
                  label: gt("Value", { $context: "enter the secret value directly" }),
                },
                ...sources.map((candidate) => ({
                  value: candidate.id as string,
                  label: candidate.label,
                })),
              ]}
              selected={sourceId ?? LITERAL_SOURCE}
              disabled={saving}
              onSelect={(value) => {
                setDraft("");
                setSourceId(sources.find((candidate) => candidate.id === value)?.id ?? null);
              }}
            />
          ) : null}
          <FieldRow
            key={sourceId ?? "literal"}
            symbol="key"
            value={draft}
            onChangeText={setDraft}
            onSubmit={submit}
            secure={sourceId === null}
            disabled={saving}
            placeholder={
              source?.referencePlaceholder ??
              (key ? gt("Saved key · enter a new one to replace") : gt("API Key"))
            }
            accessibilityLabel={
              sourceId
                ? gt("{provider} API key reference", { provider: label })
                : gt("{provider} API key", { provider: label })
            }
          />
        </MSection>
      ) : null}
      {canManage || routed ? (
        <MSection>
          {routed && !key && !canManage ? (
            <MRow
              title={gt("Ask an administrator to add an {provider} key", {
                provider: "OpenRouter",
              })}
              disabled
            />
          ) : (
            <MRow
              title={
                routed
                  ? isActive
                    ? gt("Save")
                    : gt("Save and Use")
                  : props.enable
                    ? gt("Save and Use")
                    : gt("Save Key")
              }
              action
              accessory={saving ? "spinner" : "none"}
              disabled={saving || (routed ? !routedReady : !credential)}
              onPress={submit}
            />
          )}
          {key && canManage ? (
            <MRow
              title={gt("Remove Key from Machine")}
              destructive
              accessory="none"
              disabled={saving}
              onPress={() =>
                Dialog.confirm({
                  title: gt("Remove the {provider} key from {environment}?", {
                    provider: label,
                    environment: environment.label,
                  }),
                  message: gt("Everyone using it for dictation will lose access."),
                  confirmText: gt("Remove Key"),
                  destructive: true,
                  onConfirm: () => void changeKey(null),
                })
              }
            />
          ) : null}
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

function ModelPicker(props: {
  readonly models: ReadonlyArray<{ readonly id: CloudSpeechModelId; readonly name: string }>;
  readonly value: string;
  /** The grant's model, flagged when the catalog no longer lists it. */
  readonly current: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (model: CloudSpeechModelId) => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const needle = query.trim().toLowerCase();
  const selected = props.models.find((model) => model.id === props.value);
  const matches = props.models.filter((model) =>
    `${model.name} ${model.id}`.toLowerCase().includes(needle),
  );
  const shown = showAll ? matches : matches.slice(0, MODEL_ROWS);
  const delisted =
    props.current !== undefined && !props.models.some((model) => model.id === props.current);
  return (
    <MSection
      header={gt("Model")}
      footer={
        delisted
          ? gt(
              "{provider} no longer lists {model}. Dictation stays off until you choose another model.",
              { provider: "OpenRouter", model: props.current },
            )
          : undefined
      }
    >
      <FieldRow
        symbol="magnifyingglass"
        value={query}
        onChangeText={setQuery}
        placeholder={gt("Search Transcription Models")}
        accessibilityLabel={gt("Search {provider} models", { provider: "OpenRouter" })}
        disabled={props.disabled}
      />
      {selected && !shown.some((model) => model.id === selected.id) ? (
        <MCheckRow
          title={selected.name}
          subtitle={selected.id}
          checked
          disabled={props.disabled}
          onPress={() => {}}
        />
      ) : null}
      {shown.map((model) => (
        <MCheckRow
          key={model.id}
          title={model.name}
          subtitle={model.id}
          checked={model.id === props.value}
          disabled={props.disabled}
          onPress={() => props.onChange(model.id)}
        />
      ))}
      {matches.length === 0 ? (
        <MRow title={gt("No transcription model matches.")} disabled />
      ) : matches.length > shown.length ? (
        <MRow
          title={gt("Show All {count} Models", { count: matches.length })}
          action
          accessory="none"
          onPress={() => setShowAll(true)}
        />
      ) : null}
    </MSection>
  );
}

/** A full-width field in a grouped row, led by a glyph: search and key entry. */
function FieldRow(props: {
  readonly symbol: SFSymbol;
  readonly value: string;
  readonly placeholder: string;
  readonly accessibilityLabel: string;
  readonly secure?: boolean;
  readonly disabled?: boolean;
  readonly onChangeText: (value: string) => void;
  readonly onSubmit?: () => void;
}) {
  return (
    <View style={styles.fieldRow}>
      <MSymbol name={props.symbol} size={17} color="secondaryLabel" />
      <TextInput
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor={MatterColors.placeholder}
        accessibilityLabel={props.accessibilityLabel}
        secureTextEntry={props.secure}
        editable={!props.disabled}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        maxLength={4096}
        returnKeyType={props.onSubmit ? "done" : "search"}
        onSubmitEditing={props.onSubmit}
        clearButtonMode="while-editing"
        allowFontScaling
        style={[styles.input, { color: MatterColors.label }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  providerIcon: { width: MatterSpace.iconTile, alignItems: "center" },
  fieldRow: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  input: { flex: 1, fontSize: 17, letterSpacing: -0.43, paddingVertical: 11 },
});
