import type { NativeStackHeaderItemMenuAction } from "@react-navigation/native-stack";
import { truncate } from "@t3tools/shared/String";
import { useGT } from "gt-react-native";
import { type ComponentRef, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, type ScrollView, View } from "react-native";
import type { HighlightLayoutEvent, RenderedTextChangeEvent } from "react-native-enriched-markdown";

import { useReduceMotionEnabled } from "../../../../lib/appState";
import { useStableCallback } from "../../../../lib/useStableCallback";
import {
  SelectableMarkdownText,
  type NativeMarkdownTextStyle,
} from "../../../../native/SelectableMarkdownText";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { MText } from "../ui/MText";
import {
  artifactHeadingRanges,
  artifactHeadings,
  MIN_ARTIFACT_SECTIONS,
} from "./BotArtifactOutline.logic";
import type { ArtifactStackParams } from "./BotArtifactsSheet";

export function BotArtifactOutline(props: {
  readonly markdown: string;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly scrollRef: RefObject<ComponentRef<typeof ScrollView> | null>;
  readonly onSections: (actions: NativeStackHeaderItemMenuAction[]) => void;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation<ArtifactStackParams>();
  const reduced = useReduceMotionEnabled();
  const { markdown, scrollRef, onSections } = props;
  const container = useRef<ComponentRef<typeof View>>(null);
  const layout = useRef<HighlightLayoutEvent | null>(null);
  const [headings] = useState(() => artifactHeadings(markdown));
  const [ranges, setRanges] = useState<ReturnType<typeof artifactHeadingRanges>>([]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Remove the native bar's targets when leaving this saved revision.
  useLayoutEffect(() => {
    if (!headings.length) return;
    return () => onSections([]);
  }, [headings, onSections]);

  const onRenderedTextChange = (rendered: RenderedTextChangeEvent) => {
    const next = artifactHeadingRanges(headings, rendered);
    if (
      next.length === ranges.length &&
      next.every(
        (range, i) =>
          range.start === ranges[i]?.start &&
          range.end === ranges[i]?.end &&
          range.title === ranges[i]?.title,
      )
    ) {
      return;
    }
    if (layout.current) onSections([]);
    layout.current = null;
    setRanges(next);
  };
  const jump = useStableCallback((event: HighlightLayoutEvent, top: number, label: string) => {
    const scroll = scrollRef.current;
    const content = scroll?.getInnerViewRef();
    const view = container.current;
    if (!view || !scroll || !content || layout.current !== event) return;
    view.measureLayout(content, (_x, y, _width, height) => {
      if (
        container.current !== view ||
        scrollRef.current !== scroll ||
        layout.current !== event ||
        !navigation.isFocused() ||
        top >= height
      ) {
        return;
      }
      scroll.scrollTo({ y: Math.max(0, y + top - 16), animated: !reduced });
      AccessibilityInfo.announceForAccessibility(label);
    });
  });
  const onHighlightLayout = (event: HighlightLayoutEvent) => {
    if (!container.current) return;
    layout.current = event;
    const actions: NativeStackHeaderItemMenuAction[] = [];
    for (const rect of event.highlights) {
      const range = ranges[rect.index];
      if (!range || !Number.isFinite(rect.y) || rect.y < 0 || rect.height <= 0) continue;
      const label = `${rect.index + 1}. ${truncate(range.title, 96)}`;
      actions.push({ type: "action", label, onPress: () => jump(event, rect.y, label) });
    }
    onSections(actions.length >= MIN_ARTIFACT_SECTIONS ? actions : []);
  };

  return (
    <View ref={container} collapsable={false}>
      <SelectableMarkdownText
        markdown={markdown}
        textStyle={props.textStyle}
        renderImage={({ alt }) => <MText color="secondaryInk">{alt ?? gt`Image`}</MText>}
        onLinkPress={() => {}}
        onRenderedTextChange={headings.length ? onRenderedTextChange : undefined}
        highlights={ranges.map(({ start, end }) => ({ start, end, color: "transparent" }))}
        onHighlightLayout={ranges.length ? onHighlightLayout : undefined}
      />
    </View>
  );
}
