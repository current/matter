import { computeGroupSlots } from "@t3tools/client-runtime/matter/bot-avatar";
import type { MatterBotActivity, MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { View } from "react-native";

import type { AvatarMotionMode } from "../avatar/spec";
import { MatterBotAvatar } from "../avatar/MatterBotAvatar";

type Face = Pick<MatterBotWithActivity, "id" | "avatar">;

export function RoomFaces(props: {
  readonly bots: ReadonlyArray<Face>;
  readonly size: number;
  /** The surface behind the faces, for the ring between them. */
  readonly ground: string;
  readonly activity?: MatterBotActivity;
  readonly motion?: AvatarMotionMode;
}) {
  const { size, ground } = props;
  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      {computeGroupSlots(props.bots.length, size).map(({ x, y, size: side }, index) => {
        const bot = props.bots[index];
        return bot ? (
          <View key={bot.id} style={{ position: "absolute", left: x, top: y }}>
            <MatterBotAvatar
              avatar={bot.avatar}
              identity={bot.id}
              size={side}
              activity={props.activity ?? "idle"}
              ground={ground}
              {...(props.motion ? { motion: props.motion } : {})}
            />
          </View>
        ) : null;
      })}
    </View>
  );
}
