import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { BotDayBrief } from "../bots/BotDayBrief";
import { MatterColors, useLayoutMargin } from "../ui/tokens";
import { BotModeEmptyState, BotModeTitle } from "./BotModeCrew";
import { BOT_BAR_RESERVED } from "./botModeLayout";
import type { BotModeContext } from "./useBotModeData";

/** The day brief of every machine this device can read, on a page of its own. */
export function BotModeToday(props: {
  readonly context: BotModeContext;
  /** Under a native large title (the Glass Bar's Bots page): this leads the page instead. */
  readonly header?: ReactNode;
}) {
  const gt = useGT();
  const { hosts, online, readable, labels, bots, generation } = props.context;
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  const machines = hosts.flatMap((id) =>
    online.has(id) && readable.has(id) ? [{ value: id, label: labels.get(id)! }] : [],
  );
  return (
    <NativeScrollView
      contentInsetAdjustmentBehavior={props.header ? "automatic" : "never"}
      style={styles.fill}
      contentContainerStyle={{
        paddingTop: props.header ? 0 : insets.top,
        paddingBottom: props.header ? 24 : BOT_BAR_RESERVED,
      }}
      refreshControl={
        <RefreshControl refreshing={props.context.refreshing} onRefresh={props.context.refresh} />
      }
    >
      {props.header ?? <BotModeTitle title={gt`Today`} inset={margin} />}
      {machines.length === 0 ? (
        <BotModeEmptyState
          underHeader={props.header !== undefined}
          symbol="calendar"
          title={gt`No Machines Online`}
          description={gt`Connect to a machine with Matter Bots turned on.`}
        />
      ) : (
        <BotDayBrief machines={machines} bots={bots} generation={generation} />
      )}
    </NativeScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: MatterColors.groupedBackground },
});
