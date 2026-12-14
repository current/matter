import { useRef, useState, type ReactNode } from "react";
import { StyleSheet, Text, View, type TextStyle } from "react-native";

import {
  advanceBubbleFit,
  bubbleFitProbes,
  bubbleInkLines,
  startBubbleFit,
  type BubbleFitSearch,
  type BubbleRun,
} from "./botChatRows";

/** Fitted widths by text, text size and bubble width, so a reply fits once however often it mounts. */
const fitted = new Map<string, number>();
const FITTED_LIMIT = 400;

export function fittedBubbleWidth(key: string): number | undefined {
  return fitted.get(key);
}

/** Forgets a fit the reply's own view didn't keep to, so it shows at the full width. */
export function forgetBubbleFit(key: string) {
  fitted.delete(key);
}

function remember(key: string, width: number) {
  if (fitted.size >= FITTED_LIMIT) fitted.delete(fitted.keys().next().value ?? "");
  fitted.set(key, width);
}

/**
 * Plain words keep the lines they wrap to at the bubble's full width, as Messages keeps them: the
 * words are laid out at that width, then each line alone without the space it broke at, and the
 * bubble ends on the widest one's ink.
 */
export function ProseFit(props: {
  readonly fitKey: string;
  readonly maxWidth: number;
  readonly runs: readonly BubbleRun[];
  readonly textStyle: TextStyle;
  readonly codeStyle: TextStyle;
  readonly onFit: (width: number) => void;
}) {
  const [lines, setLines] = useState<{
    readonly key: string;
    readonly runs: readonly (readonly BubbleRun[])[];
  } | null>(null);
  const ink = lines?.key === props.fitKey ? lines.runs : null;
  const setRuns = (runs: readonly BubbleRun[], at: string) => {
    let offset = 0;
    return runs.map((run) => {
      const start = offset;
      offset += run.text.length;
      return (
        <Text key={`${at}:${start}`} style={run.code ? props.codeStyle : undefined}>
          {run.text}
        </Text>
      );
    });
  };
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.probes}
    >
      {ink === null ? (
        <Text
          style={[props.textStyle, { width: props.maxWidth }]}
          onTextLayout={(event) => {
            const laidOut = event.nativeEvent.lines.map((line) => line.text);
            if (laidOut.length < 2) {
              remember(props.fitKey, props.maxWidth);
              props.onFit(props.maxWidth);
              return;
            }
            setLines({ key: props.fitKey, runs: bubbleInkLines(props.runs, laidOut) });
          }}
        >
          {setRuns(props.runs, "all")}
        </Text>
      ) : (
        <Text
          style={props.textStyle}
          onTextLayout={(event) => {
            const widest = Math.max(0, ...event.nativeEvent.lines.map((line) => line.width));
            const width = Math.min(props.maxWidth, Math.ceil(widest * 3) / 3);
            remember(props.fitKey, width);
            props.onFit(width);
          }}
        >
          {ink.flatMap((line, index) => [
            ...(index > 0 ? ["\n"] : []),
            ...setRuns(line, `line${index}`),
          ])}
        </Text>
      )}
    </View>
  );
}

/**
 * Lays hidden copies of a reply out at a few widths per frame until it finds its longest line,
 * then reports the width its bubble's text takes.
 */
export function BubbleFit(props: {
  readonly fitKey: string;
  readonly maxWidth: number;
  readonly onFit: (width: number) => void;
  readonly children: ReactNode;
}) {
  const [state, setState] = useState<{
    readonly key: string;
    readonly round: number;
    readonly search: BubbleFitSearch;
  }>(() => ({ key: props.fitKey, round: 0, search: startBubbleFit(props.maxWidth) }));
  const current =
    state.key === props.fitKey
      ? state
      : { key: props.fitKey, round: 0, search: startBubbleFit(props.maxWidth) };
  const probes = bubbleFitProbes(current.search);
  const heights = useRef(new Map<string, number>());
  const record = (index: number, height: number) => {
    const round = `${current.key}:${current.round}`;
    heights.current.set(`${round}:${index}`, height);
    const laidOut = probes.map((width, at) => ({
      width,
      height: heights.current.get(`${round}:${at}`),
    }));
    if (laidOut.some((probe) => probe.height === undefined)) return;
    heights.current.clear();
    const next = advanceBubbleFit(
      current.search,
      laidOut.map((probe) => ({ width: probe.width, height: probe.height ?? 0 })),
    );
    if (typeof next === "number") {
      remember(current.key, next);
      props.onFit(next);
      return;
    }
    setState({ key: current.key, round: current.round + 1, search: next });
  };
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.probes}
    >
      {probes.map((width, index) => (
        <View
          key={`${current.round}:${width}`}
          style={{ width }}
          onLayout={(event) => record(index, event.nativeEvent.layout.height)}
        >
          {props.children}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  probes: { position: "absolute", top: 0, left: 0, opacity: 0 },
});
