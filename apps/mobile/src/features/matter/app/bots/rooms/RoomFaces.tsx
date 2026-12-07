import type { MatterBotActivity, MatterBotWithActivity } from "@t3tools/contracts";
import { StyleSheet, View } from "react-native";

import { MatterBotAvatar } from "../avatar/MatterBotAvatar";

type Face = Pick<MatterBotWithActivity, "id" | "avatar">;

/**
 * A room's members as one picture, as Messages draws a group: one face fills the box; two or more
 * sit on a diagonal, the first in front, each ringed in the ground so they read apart.
 */
export function RoomFaces(props: {
  readonly bots: ReadonlyArray<Face>;
  readonly size: number;
  /** The surface behind the faces, for the ring between them. */
  readonly ground: string;
  readonly activity?: MatterBotActivity;
}) {
  const { size, ground } = props;
  const shown = props.bots.slice(0, 2);
  if (shown.length < 2) {
    const only = shown[0];
    return (
      <View style={{ width: size, height: size }}>
        {only ? (
          <MatterBotAvatar
            avatar={only.avatar}
            identity={only.id}
            size={size}
            activity={props.activity ?? "idle"}
            ground={ground}
          />
        ) : null}
      </View>
    );
  }
  const face = Math.round(size * 0.68);
  const ring = Math.max(1.5, size / 26);
  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      {[...shown].reverse().map((bot, index) => (
        <View
          key={bot.id}
          style={[
            styles.face,
            index === 0
              ? { top: 0, right: 0 }
              : { bottom: 0, left: 0, borderWidth: ring, borderColor: ground },
            {
              width: face + (index === 0 ? 0 : ring * 2),
              height: face + (index === 0 ? 0 : ring * 2),
              borderRadius: face,
              backgroundColor: ground,
              margin: index === 0 ? 0 : -ring,
            },
          ]}
        >
          <MatterBotAvatar
            avatar={bot.avatar}
            identity={bot.id}
            size={face}
            activity={props.activity ?? "idle"}
            ground={ground}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  face: { position: "absolute", alignItems: "center", justifyContent: "center" },
});
