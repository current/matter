import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useState } from "react";
import { StyleSheet, useColorScheme, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, { runOnJS, runOnUI } from "react-native-reanimated";

import { ComposerEditor } from "../../../../components/ComposerEditor";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useQuietThreadShell } from "../../../../state/entities";
import {
  setComposerDraftText,
  useComposerDraft,
  useComposerDraftSelection,
} from "../../../../state/use-composer-drafts";
import { afterCommitMount } from "../chat/ChatMotionHeight";
import { useChatCreationDetail } from "../chat/chatCreation";
import { usePageSlideDock } from "../navigation/PageSlideLayout";
import { useInterfaceFontFamilies } from "../ui/interfaceFontStore";
import { useBarReach, useChatColumn, useLayoutMargin } from "../ui/tokens";
import { composerKeyboardOffset, oneRowSaving, useComposerRestPadding } from "./ComposerCard";
import {
  afterComposerFocusSettled,
  clearComposerFocusHandoff,
  disarmComposerFocusHandoff,
  holdComposerFocusHandoff,
  isComposerFocusHandedOff,
  rearmComposerFocusHandoff,
} from "./composerFocusHandoff";
import { composerEditorMetrics } from "./composerLogic";
import { COMPOSER_QUIET_INK } from "./ComposerRow";
import { ComposerSurface } from "./ComposerSurface";
import { releaseKeyboard } from "./keyboardHold";
import { useShortKeyboardPage } from "./oneRowBox";
import { useComposerMetrics } from "./useComposerMetrics";

/**
 * The new chat's composer until the machine has made its thread: an empty card in its place that
 * takes the keyboard from Home's field and gives it to the composer's. What is typed meanwhile is
 * the chat's draft.
 */
export function ComposerStandIn(props: {
  readonly thread: ScopedThreadRef;
  readonly height: number;
}) {
  const threadKey = scopedThreadKey(props.thread.environmentId, props.thread.threadId);
  const failed = useChatCreationDetail(props.thread).failedCreation !== null;
  const waits = useQuietThreadShell(props.thread) === null;
  const [shown, setShown] = useState(() => waits && isComposerFocusHandedOff(threadKey));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes the keyboard once UIKit has mounted the field, and leaves once the composer's has it
  useLayoutEffect(() => {
    if (!shown) return;
    const cancel = afterComposerFocusSettled(threadKey, () => setShown(false));
    afterCommitMount(() =>
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() => runOnJS(holdComposerFocusHandoff)(threadKey));
      })(),
    );
    return cancel;
  }, [shown, threadKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a chat that failed or closed before its composer came must not leave a handoff behind
  useEffect(() => {
    if (failed) releaseKeyboard(threadKey);
    if (!shown) return;
    if (failed) clearComposerFocusHandoff(threadKey);
    return () => clearComposerFocusHandoff(threadKey);
  }, [shown, failed, threadKey]);
  return shown ? <StandInCard threadKey={threadKey} height={props.height} /> : null;
}

function StandInCard(props: { readonly threadKey: string; readonly height: number }) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const fontFamily = useInterfaceFontFamilies().regular;
  const metrics = useComposerMetrics();
  // It has the keyboard, so on a short page the composer it stands in for is in one row.
  const oneRow = useShortKeyboardPage() && !metrics.accessibilitySize;
  const margin = useLayoutMargin();
  const restPadding = useComposerRestPadding();
  const reach = useBarReach();
  const dockFrame = usePageSlideDock(reach.left, reach.right);
  const column = useChatColumn() + 2 * margin;
  const draft = useComposerDraft(props.threadKey);
  // Only for the letters the handoff puts in front: the caret belongs after them.
  const caret = useComposerDraftSelection(props.threadKey, draft.text);
  const editor = composerEditorMetrics({
    lineHeight: metrics.text.lineHeight,
    contentHeight: metrics.text.lineHeight,
    inset: metrics.editorInset,
    minHeight: metrics.control,
    maxLines: metrics.maxLines,
    maxHeight: metrics.maxEditorHeight,
  });
  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
      offset={{ closed: 0, opened: composerKeyboardOffset(restPadding) }}
    >
      <Animated.View pointerEvents="box-none" style={[styles.dock, dockFrame]}>
        <View
          style={{
            width: "100%",
            maxWidth: column,
            height: props.height,
            paddingHorizontal: margin,
            paddingBottom: restPadding,
          }}
        >
          <ComposerSurface
            radius={oneRow ? metrics.control / 2 : metrics.radius}
            style={[styles.card, oneRow ? { marginTop: oneRowSaving(metrics) } : null]}
          >
            <View
              style={
                oneRow
                  ? {
                      paddingLeft: metrics.edgeInset + metrics.target,
                      paddingRight: metrics.textInset,
                    }
                  : [styles.field, { paddingHorizontal: metrics.textInset }]
              }
            >
              <ComposerEditor
                autoFocus
                draftKey={props.threadKey}
                multiline
                value={draft.text}
                {...(caret === null ? {} : { selection: caret })}
                onChangeText={(text) => setComposerDraftText(props.threadKey, text)}
                onFocus={() => rearmComposerFocusHandoff(props.threadKey)}
                onBlur={() => disarmComposerFocusHandoff(props.threadKey)}
                placeholder={gt({ context: "composer" })`Ask Matter anything`}
                contentInsetVertical={metrics.editorInset}
                maxLines={metrics.maxLines}
                caretColor={dark ? "#FFFFFF" : "#000000"}
                placeholderColor={dark ? COMPOSER_QUIET_INK.dark : COMPOSER_QUIET_INK.light}
                style={{ height: editor.frameHeight }}
                textStyle={{
                  fontFamily,
                  fontSize: metrics.text.fontSize,
                  lineHeight: metrics.text.lineHeight,
                  color: dark ? "#FFFFFF" : "#000000",
                }}
              />
            </View>
          </ComposerSurface>
        </View>
      </Animated.View>
    </KeyboardStickyView>
  );
}

const styles = StyleSheet.create({
  dock: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center" },
  card: { flex: 1 },
  field: { paddingTop: 4 },
});
