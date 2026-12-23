import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";

/** Heads a side answer. The quote names the message only where the two can't sit together. */
export function MatterSideAnswerLabel(props: { readonly quote: string }) {
  const gt = useGT();
  return (
    <View className="mb-1 flex-row items-center gap-1.5">
      <SymbolView name="text.bubble" size={13} tintColorClassName="accent-icon-subtle" />
      <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
        {props.quote ? gt`Quick answer to “${{ quote: props.quote }}”` : gt`Quick answer`}
      </Text>
    </View>
  );
}
