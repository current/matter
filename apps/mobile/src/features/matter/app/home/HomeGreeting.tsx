import { useAuth, useUser } from "@clerk/expo";
import { useGT } from "gt-react-native";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";

import { T3Wordmark } from "../../../../components/T3Wordmark";
import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { useShellPalette } from "../navigation/shellPalette";
import { MText } from "../ui/MText";

interface GreetingProps {
  readonly onLayout?: (event: LayoutChangeEvent) => void;
}

/** The Matter mark over "Hey <first name>," and the question, as Sleeve's Home greets you. */
export function HomeGreeting(props: GreetingProps) {
  return hasCloudPublicConfig() ? (
    <AccountGreeting {...props} />
  ) : (
    <Greeting {...props} name={null} />
  );
}

/** The first name comes from the signed-in Matter Connect account. */
function AccountGreeting(props: GreetingProps) {
  const { isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const name = isSignedIn ? user?.firstName?.trim() || null : null;
  return <Greeting {...props} name={name} />;
}

function Greeting(props: GreetingProps & { readonly name: string | null }) {
  const gt = useGT();
  const palette = useShellPalette();
  const hello = props.name ? gt("Hey {name},", { name: props.name }) : gt("Hey there,");
  const question = gt("how can I help you today?");
  return (
    <View
      style={styles.block}
      onLayout={props.onLayout}
      accessible
      accessibilityRole="header"
      accessibilityLabel={`${hello} ${question}`}
    >
      <T3Wordmark height={38.5} color={palette.ink} />
      <View style={styles.lines}>
        <MText
          variant="title1"
          weight="400"
          align="center"
          style={[styles.line, { color: palette.ink }]}
        >
          {hello}
        </MText>
        <MText
          variant="title1"
          weight="400"
          align="center"
          style={[styles.line, { color: palette.secondaryInk }]}
        >
          {question}
        </MText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The bottom padding lifts the block a little above the room's centre, as the reference sits.
  block: { alignItems: "center", gap: 8, paddingHorizontal: 24, paddingBottom: 8 },
  lines: { alignItems: "center" },
  line: { lineHeight: 32, letterSpacing: 0 },
});
