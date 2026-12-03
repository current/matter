import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { useEnvironments } from "../../../../../../state/environments";
import { useVoiceModels } from "../../../../../settings/VoiceModelSection";
import { voiceSpeechBenchmarksAtom } from "../../../../../voice-input/voiceDestination";
import {
  useMatterNavigation,
  useMatterRoute,
  type SettingsStackParamList,
} from "../../../navigation/matterRoutes";
import { MEmptyState } from "../../../ui/MEmptyState";
import { MSection } from "../../../ui/MList";
import { MGroupedScreen } from "../../../ui/MScreen";
import { VoiceModelRow } from "./voiceModelRows";

export function VoiceModelsScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const route = useMatterRoute<SettingsStackParamList, "VoiceModels">();
  const environmentId = route.params.environmentId as EnvironmentId;
  const { environments } = useEnvironments();
  const label =
    environments.find((environment) => environment.environmentId === environmentId)?.label ??
    gt("This machine");
  const voice = useVoiceModels(environmentId, label);
  const benchmarks = new Map(
    (
      AsyncResult.getOrElse(useAtomValue(voiceSpeechBenchmarksAtom(environmentId)), () => null)
        ?.models ?? []
    ).map((model) => [model.id, model.benchmark]),
  );
  const language = new Intl.DateTimeFormat().resolvedOptions().locale.split("-")[0]!.toLowerCase();
  const [query, setQuery] = useState("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the search field is the native UISearchController, configured through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        placeholder: gt("Models or Languages"),
        hideWhenScrolling: false,
        onChangeText: (event) => setQuery(event.nativeEvent.text),
      },
    });
  }, [navigation, gt]);

  const needle = query.trim().toLowerCase();
  // Catalog order, not state order: re-sorting when a download finishes would move rows under a tap.
  const models = voice.models
    .map((model) => {
      const benchmark = benchmarks.get(model.id);
      return benchmark ? { ...model, benchmark } : model;
    })
    .filter((model) =>
      `${model.name} ${model.description} ${model.languages.join(" ")}`
        .toLowerCase()
        .includes(needle),
    );

  return (
    <MGroupedScreen keyboard>
      {models.length > 0 ? (
        <MSection
          iconInset
          footer={
            voice.canManage
              ? gt(
                  "{environment} transcribes with the checked model. Downloads run on {environment}.",
                  {
                    environment: label,
                  },
                )
              : gt("This connection can’t change settings on {environment}.", {
                  environment: label,
                })
          }
        >
          {models.map((model) => (
            <VoiceModelRow key={model.id} model={model} voice={voice} language={language} />
          ))}
        </MSection>
      ) : voice.loading ? (
        <View style={styles.loading}>
          <ActivityIndicator />
        </View>
      ) : (
        <MEmptyState
          symbol={needle ? "magnifyingglass" : "waveform"}
          title={needle ? gt("No Results") : gt("No Transcription Models")}
          description={
            needle
              ? gt("Try another name or language.")
              : gt("{environment} has no models to list.", { environment: label })
          }
        />
      )}
    </MGroupedScreen>
  );
}

const styles = StyleSheet.create({ loading: { paddingVertical: 32 } });
