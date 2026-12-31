import type {
  MatterVoiceLibraryPage,
  MatterVoiceLibraryVoice,
} from "@t3tools/contracts/matterVoice";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { pickVoiceConnection } from "../../../../../matter-voice/mobileVoiceContext";
import {
  useMatterNavigation,
  useMatterRoute,
  type SettingsStackParamList,
} from "../../../navigation/matterRoutes";
import { MEmptyState } from "../../../ui/MEmptyState";
import { MSkeletonSection } from "../../../ui/MSkeleton";
import { MRow, MSection } from "../../../ui/MList";
import { MGroupedScreen } from "../../../ui/MScreen";
import { MSymbol } from "../../../ui/MSymbol";
import { selectionHaptic } from "../../../ui/haptics";
import { useMatterGlyphScale, useMatterTint } from "../../../ui/tokens";
import { useVoicePreview, voiceDetailLine } from "../../../voice/VoicePickerSection";
import { readVoiceLibrary, saveVoice } from "../../../voice/voiceRuntimeApi";

interface LibraryResults {
  readonly search: string;
  readonly state: "ready" | "unavailable" | "failed";
  readonly voices: ReadonlyArray<MatterVoiceLibraryVoice>;
  readonly hasMore: boolean;
  readonly page: number;
}

function readPage(
  page: Promise<MatterVoiceLibraryPage>,
  search: string,
  index: number,
): Promise<LibraryResults> {
  return page.then(
    (result) => ({
      search,
      state: result.available ? "ready" : "unavailable",
      voices: result.voices,
      hasMore: result.available && result.hasMore,
      page: index,
    }),
    () => ({ search, state: "failed", voices: [], hasMore: false, page: index }),
  );
}

/**
 * ElevenLabs' public Voice Library, searched with the machine's key. A library voice speaks by its
 * ID, so choosing one adds nothing to the account; its sample costs nothing.
 */
export function VoiceLibraryScreen() {
  const gt = useGT();
  const tint = useMatterTint();
  const glyphScale = useMatterGlyphScale();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const route = useMatterRoute<SettingsStackParamList, "VoiceLibrary">();
  const [machine] = useState(() => pickVoiceConnection(route.params.environmentId));
  const [selected, setSelected] = useState(route.params.selectedVoiceId);
  const [saveFailed, setSaveFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<LibraryResults | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef(0);
  const preview = useVoicePreview();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the search field is the native UISearchController, configured through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        placeholder: gt`Voices`,
        placement: "stacked",
        hideWhenScrolling: false,
        onChangeText: (event) => setQuery(event.nativeEvent.text),
      },
    });
  }, [navigation, gt]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for a pause in typing before asking the machine
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the first page from the machine whenever the search changes
  useEffect(() => {
    if (!machine) return;
    const abort = new AbortController();
    const id = ++request.current;
    void readPage(
      readVoiceLibrary(machine, { search, sort: "trending", page: 0 }, abort.signal),
      search,
      0,
    ).then((next) => {
      if (id !== request.current || abort.signal.aborted) return;
      setLoadingMore(false);
      setResults(next);
    });
    return () => abort.abort();
  }, [machine, search]);

  const current = results?.search === search ? results : null;
  // While a new search loads, the last results stay up.
  const voices = current ? current.voices : results?.state === "ready" ? results.voices : [];

  const loadMore = () => {
    if (!machine || !current || current.state !== "ready" || !current.hasMore || loadingMore) {
      return;
    }
    const id = request.current;
    const page = current.page + 1;
    setLoadingMore(true);
    void readPage(readVoiceLibrary(machine, { search, sort: "trending", page }), search, page).then(
      (next) => {
        if (id !== request.current) return;
        setLoadingMore(false);
        // A failed page leaves what loaded; scrolling on tries again.
        if (next.state !== "ready") return;
        setResults((latest) => {
          if (latest?.search !== search) return latest;
          const known = new Set(latest.voices.map((voice) => voice.id));
          return {
            ...latest,
            voices: [...latest.voices, ...next.voices.filter((voice) => !known.has(voice.id))],
            hasMore: next.hasMore,
            page,
          };
        });
      },
    );
  };

  const choose = (voice: MatterVoiceLibraryVoice) => {
    if (!machine) return;
    selectionHaptic();
    preview.play(voice);
    if (voice.id === selected) return;
    const previous = selected;
    setSelected(voice.id);
    setSaveFailed(false);
    saveVoice(machine, { id: voice.id, name: voice.name, preset: false }).catch(() => {
      setSelected(previous);
      setSaveFailed(true);
    });
  };

  if (!machine) {
    return (
      <MGroupedScreen>
        <MEmptyState
          page
          symbol="wifi.slash"
          title={gt`Not Connected`}
          description={gt`Connect to the machine Voice Mode uses to search its Voice Library.`}
        />
      </MGroupedScreen>
    );
  }

  const state = current?.state ?? (results?.state === "ready" ? "ready" : null);
  const empty =
    state === "unavailable" ? (
      <MEmptyState
        page
        symbol="key"
        title={gt`No ElevenLabs Key`}
        description={gt`Add an ElevenLabs key in Matter's Voice settings on ${{ machine: machine.label }} to search the Voice Library.`}
      />
    ) : state === "failed" ? (
      <MEmptyState
        page
        symbol="exclamationmark.triangle"
        title={gt`Couldn't Search`}
        description={gt`${{ machine: machine.label }} couldn't reach the Voice Library. Check the connection and try again.`}
      />
    ) : state === null ? (
      <MSkeletonSection rows={4} face={{ size: 28, radius: 14 }} />
    ) : voices.length === 0 ? (
      <MEmptyState
        page
        symbol="magnifyingglass"
        title={gt`No Results`}
        description={gt`Try another name, accent or style.`}
      />
    ) : null;

  return (
    <MGroupedScreen keyboard onNearEnd={loadMore}>
      {empty ?? (
        <MSection
          footer={
            saveFailed
              ? gt`Couldn't save the voice on ${{ machine: machine.label }}. Try again.`
              : gt`Voice Mode on ${{ machine: machine.label }} speaks in the checked voice. Voices marked with credits cost more to speak.`
          }
        >
          {voices.map((voice) => {
            const playing = preview.playingId === voice.id;
            const credits = voice.creditMultiplier
              ? gt`${{ rate: voice.creditMultiplier }}× credits`
              : null;
            return (
              <MRow
                key={voice.id}
                title={voice.name}
                subtitle={voiceDetailLine(voice, credits ? [credits] : [])}
                accessibilityHint={
                  voice.previewUrl ? gt`Chooses this voice and plays a sample.` : undefined
                }
                leading={
                  <Pressable
                    accessible={false}
                    disabled={!voice.previewUrl}
                    hitSlop={8}
                    onPress={() => (playing ? preview.stop() : preview.play(voice))}
                  >
                    <MSymbol
                      name={playing ? "stop.circle.fill" : "play.circle.fill"}
                      size={28 * glyphScale}
                      tintColor={voice.previewUrl ? tint : undefined}
                      color={voice.previewUrl ? undefined : "tertiaryLabel"}
                    />
                  </Pressable>
                }
                accessory={voice.id === selected ? "check" : "none"}
                onPress={() => choose(voice)}
              />
            );
          })}
        </MSection>
      )}
      {loadingMore ? (
        <View style={styles.more}>
          <ActivityIndicator />
        </View>
      ) : null}
    </MGroupedScreen>
  );
}

const styles = StyleSheet.create({
  more: { paddingVertical: 16 },
});
