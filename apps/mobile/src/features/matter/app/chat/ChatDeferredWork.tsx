import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { selectionHaptic } from "../ui/haptics";
import { MatterColors } from "../ui/tokens";
import { useWorkLane } from "./cards/workLane";
import {
  createDeferredWorkAnchorDeduper,
  deferredWorkAnchorsKey,
  isDeferredWorkLoadOk,
} from "./chatDeferredWorkLogic";
import { useChatTranscript } from "./ChatTranscriptContext";
import type { ChatWorkGroup } from "./chatTranscriptRows";

const anchorDeduper = createDeferredWorkAnchorDeduper();
const SKELETON_WIDTHS = ["42%", "64%", "34%"] as const;

export function useDeferredWorkGroup(
  group: ChatWorkGroup,
  onToggle: () => void,
): {
  readonly loading: boolean;
  readonly error: string | null;
  readonly onPress: () => void;
} {
  const gt = useGT();
  const transcript = useChatTranscript();
  const loadWork = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const canLoad = transcript.externalEntries === null;
  const anchorsKey = canLoad ? deferredWorkAnchorsKey(group.deferredWorkItemIds) : "";
  const { environmentId, threadId } = transcript;
  const loadKey = anchorsKey ? `${environmentId}\0${threadId}\0${anchorsKey}` : "";
  const [failedKey, setFailedKey] = useState<string | null>(null);
  if (!group.open && failedKey !== null) setFailedKey(null);
  const attemptedKeyRef = useRef<string | null>(null);
  const tokenRef = useRef(0);
  const mountedRef = useRef(true);

  const load = (force: boolean) => {
    if (!loadKey) return;
    if (!force && attemptedKeyRef.current === loadKey) return;
    attemptedKeyRef.current = loadKey;
    const token = ++tokenRef.current;
    const anchorIds = anchorsKey.split("\n");
    void Promise.all(
      anchorIds.map((workAnchorId) =>
        anchorDeduper.load(`${environmentId}\0${threadId}\0${workAnchorId}`, async () =>
          isDeferredWorkLoadOk(
            await loadWork({ environmentId, input: { threadId, workAnchorId } }),
          ),
        ),
      ),
    ).then((results) => {
      if (!mountedRef.current || tokenRef.current !== token) return;
      if (results.some((ok) => !ok)) {
        setFailedKey(loadKey);
      } else {
        setFailedKey((current) => (current === loadKey ? null : current));
      }
    });
  };

  const loadOnExpand = useEffectEvent(() => load(false));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks unmount so in-flight deferred work loads never update state after unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      tokenRef.current += 1;
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads deferred server work history only while the group is expanded
  useEffect(() => {
    if (!group.open || !loadKey) {
      tokenRef.current += 1;
      attemptedKeyRef.current = null;
      return;
    }
    loadOnExpand();
  }, [group.open, loadKey]);

  const failed = group.open && loadKey !== "" && failedKey === loadKey;
  const error = failed ? gt`Couldn't load work. Tap to retry.` : null;
  const loading = group.open && loadKey !== "" && !failed;
  const onPress = () => {
    selectionHaptic();
    if (error !== null && group.open) {
      setFailedKey(null);
      load(true);
      return;
    }
    if (group.open) setFailedKey(null);
    onToggle();
  };

  return { loading, error, onPress };
}

/** Static placeholder rows shown under an expanded work fold while deferred steps load. */
export function WorkGroupLoadingSkeleton(props: { readonly indent?: number }) {
  const { lane, gap } = useWorkLane();
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.skeleton, props.indent ? { paddingLeft: props.indent } : null]}
    >
      {SKELETON_WIDTHS.map((width) => (
        <View key={width} style={[styles.skeletonRow, { gap }]}>
          <View style={[styles.skeletonGlyphSlot, { width: lane }]}>
            <View style={styles.skeletonGlyph} />
          </View>
          <View style={[styles.skeletonBar, { width }]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  skeleton: { gap: 8, paddingTop: 2, paddingBottom: 8 },
  skeletonRow: { flexDirection: "row", alignItems: "center", minHeight: 20 },
  skeletonGlyphSlot: { alignItems: "center" },
  skeletonGlyph: {
    width: 12,
    height: 12,
    borderRadius: 4,
    backgroundColor: MatterColors.fill,
  },
  skeletonBar: {
    height: 10,
    borderRadius: 5,
    backgroundColor: MatterColors.fill,
  },
});
