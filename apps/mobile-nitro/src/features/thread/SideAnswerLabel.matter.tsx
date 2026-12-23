import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";

/** Heads a side answer. The quote names the message only where the two can't sit together. */
export function SideAnswerLabel(props: { readonly quote: string }) {
  const theme = useTheme();
  const m = useMessages();
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Icon name="text.bubble" size={13} color={theme.iconSubtle} />
      <Text fontSize={13} color={theme.secondary} numberOfLines={1}>
        {props.quote ? m(msg`Quick answer to “${{ quote: props.quote }}”`) : m(msg("Quick answer"))}
      </Text>
    </View>
  );
}
