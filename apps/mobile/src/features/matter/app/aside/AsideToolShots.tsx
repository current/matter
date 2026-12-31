import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AsideTranscriptImage } from "@t3tools/contracts/matterAside";
import { Image as ExpoImage } from "expo-image";
import { useGT } from "gt-react-native";
import { createContext, use, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { useChatTranscript } from "../chat/ChatTranscriptContext";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import { asideMediaFile } from "./asideApi";

/** An Aside chat's tool screenshots, by the tool row they belong to. */
export interface AsideToolShotsValue {
  readonly environmentId: EnvironmentId;
  readonly images: ReadonlyMap<string, ReadonlyArray<AsideTranscriptImage>>;
}

export const AsideToolShotsContext = createContext<AsideToolShotsValue | null>(null);

const NONE: ReadonlyArray<AsideTranscriptImage> = [];

/** The screenshots of one tool row; none outside an Aside chat. */
export function useAsideToolShots(itemId: string): ReadonlyArray<AsideTranscriptImage> {
  return use(AsideToolShotsContext)?.images.get(itemId) ?? NONE;
}

/** A tool row's screenshots under its arguments, each opening full screen. */
export function AsideToolShots(props: { readonly itemId: string }) {
  const value = use(AsideToolShotsContext);
  const images = useAsideToolShots(props.itemId);
  if (value === null || images.length === 0) return null;
  return (
    <View style={styles.shots}>
      {images.map((image, index) => (
        <AsideToolShot
          key={image.path}
          environmentId={value.environmentId}
          image={image}
          index={index}
          count={images.length}
        />
      ))}
    </View>
  );
}

type Loaded = { readonly path: string; readonly uri: string | null; readonly failed: boolean };

function AsideToolShot(props: {
  readonly environmentId: EnvironmentId;
  readonly image: AsideTranscriptImage;
  readonly index: number;
  readonly count: number;
}) {
  const gt = useGT();
  const transcript = useChatTranscript();
  const { image } = props;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [ratio, setRatio] = useState(16 / 10);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the screenshot's bytes over the machine's authenticated route into a cached file
  useEffect(() => {
    let live = true;
    asideMediaFile(props.environmentId, image.path, image.mimeType).then(
      (uri) => live && setLoaded({ path: image.path, uri, failed: false }),
      () => live && setLoaded({ path: image.path, uri: null, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [props.environmentId, image.path, image.mimeType]);
  const current = loaded?.path === image.path ? loaded : null;
  const label =
    props.count > 1
      ? gt`Screenshot ${{ index: props.index + 1 }} of ${{ count: props.count }}`
      : gt`Screenshot`;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={label}
      accessibilityHint={gt`Opens the screenshot full screen`}
      disabled={current?.uri == null}
      onPress={() => {
        if (current?.uri == null) return;
        transcript.onPreview({ kind: "image", uri: current.uri, mimeType: image.mimeType });
      }}
      style={({ pressed }) => [
        styles.shot,
        { aspectRatio: ratio, backgroundColor: MatterColors.fill },
        pressed ? styles.pressed : null,
      ]}
    >
      {current?.uri != null ? (
        <ExpoImage
          source={{ uri: current.uri }}
          contentFit="cover"
          contentPosition="top"
          style={StyleSheet.absoluteFill}
          onLoad={(event) => {
            const { width, height } = event.source;
            if (width > 0 && height > 0) setRatio(Math.max(0.6, Math.min(2.4, width / height)));
          }}
          accessibilityIgnoresInvertColors
        />
      ) : current?.failed ? (
        <View style={styles.center}>
          <MSymbol name="photo" size={20} color="secondaryLabel" />
          <MText variant="footnote" color="secondaryLabel">
            {gt`Couldn’t load the screenshot.`}
          </MText>
        </View>
      ) : (
        <View style={styles.center}>
          <ActivityIndicator />
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shots: { gap: 8, paddingTop: 8 },
  shot: {
    width: "100%",
    maxHeight: 360,
    borderRadius: 10,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  pressed: { opacity: 0.7 },
  center: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: 6 },
});
