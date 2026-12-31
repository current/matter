import type { PullRequestActor } from "@t3tools/contracts/pullRequest";
import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";

import { MText } from "../ui/MText";
import { MatterColors, useMatterGlyphScale } from "../ui/tokens";

/** An account's picture as Mail shows a sender's, or its initial. The name beside it is what's read. */
export function PullRequestFace(props: {
  readonly actor: PullRequestActor | null;
  readonly size?: number;
}) {
  const size = (props.size ?? 28) * useMatterGlyphScale();
  const { actor } = props;
  const round = { width: size, height: size, borderRadius: size / 2 };
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[round, styles.face]}
    >
      {actor?.avatarUrl ? (
        <Image
          source={{ uri: actor.avatarUrl }}
          recyclingKey={actor.avatarUrl}
          cachePolicy="memory-disk"
          style={round}
        />
      ) : (
        <MText
          allowFontScaling={false}
          color="secondaryLabel"
          weight="600"
          style={{ fontSize: size * 0.45, lineHeight: size * 0.6 }}
        >
          {actor ? [...actor.login][0]?.toUpperCase() : "?"}
        </MText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  face: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: MatterColors.fill,
  },
});
