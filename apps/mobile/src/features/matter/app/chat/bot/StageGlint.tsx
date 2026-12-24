import { StyleSheet, type ColorValue } from "react-native";

import { Glint } from "../../ui/LiveGlint";
import { MatterStatusText, type StatusTextOverProps } from "../../ui/MatterStatusText";
import { useMatterMotion } from "../chatMotion";

// Measured off the stage's reference; one pass clears the widest line it draws.
const STAGE_BAND = { speed: 260, ahead: 40, behind: 80, pass: 720 } as const;

/** The working line: grey words a dark glint keeps crossing. Reduce Motion holds them grey. */
export function StageGlint(props: {
  readonly text: string;
  readonly color: ColorValue;
  readonly glint: ColorValue;
}) {
  const { reduced } = useMatterMotion();
  return (
    <MatterStatusText
      text={props.text}
      color={props.color}
      glint={props.glint}
      style={styles.words}
      {...(reduced ? {} : { over: StageBand })}
    />
  );
}

function StageBand(props: StatusTextOverProps) {
  return <Glint {...props} band={STAGE_BAND} />;
}

const styles = StyleSheet.create({
  words: { fontSize: 17, lineHeight: 24, includeFontPadding: false },
});
