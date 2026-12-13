import { useAtomValue } from "@effect/atom-react";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useMessages } from "gt-react-native";
import { useId, useLayoutEffect, useRef } from "react";
import { AppState } from "react-native";

import { useStableCallback } from "../../../../../lib/useStableCallback";
import { usePreparedConnection } from "../../../../../state/session";
import { useVoiceInputController } from "../../../../voice-input/useVoiceInputController";
import { voiceInputAtom } from "../../../../voice-input/VoiceInputProvider";
import { resolveVoiceComposerPresentation } from "../../../../voice-input/voiceInputPresentation";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../../navigation/matterRoutes";
import { getVoiceModeSnapshot, useVoiceMode } from "../../voice/voiceModeStore";

export function useRoomDictation(input: {
  readonly allowed: (() => boolean) | null;
  readonly label: string;
  readonly text: string;
  readonly onInsert: (text: string) => void;
}) {
  const messages = useMessages();
  const navigation = useMatterNavigation();
  const route = useMatterRoute<MatterRootParamList, "BotRoom">();
  const { environmentId, roomId } = route.params;
  const connection = Option.getOrNull(usePreparedConnection(environmentId as EnvironmentId));
  // A second copy of the same room on the stack must never adopt or cancel this one's recording.
  const ownerKey = `room:${useId()}`;
  const { session } = useAtomValue(voiceInputAtom);
  const voiceMode = useVoiceMode();
  const enabled = !!input.allowed && !!connection && !voiceMode.runtime.open;
  const mounted = useRef(false);
  const confirmedAt = useRef(-Infinity);
  const current = useStableCallback(() => {
    if (!mounted.current || !input.allowed?.() || getVoiceModeSnapshot().runtime.open) return false;
    const state = navigation.getState();
    const active = state?.routes[state.index];
    return (
      active?.key === route.key &&
      active.name === "BotRoom" &&
      !!active.params &&
      "roomId" in active.params &&
      "environmentId" in active.params &&
      active.params.environmentId === environmentId &&
      active.params.roomId === roomId
    );
  });
  const read = useStableCallback(() => (current() ? input.text : null));
  const voice = useVoiceInputController({
    ownerKey,
    label: input.label,
    disabled: !enabled,
    hidden: !enabled,
    readDraftMessage: read,
    // Appending preserves the addressed handle even when it is selected in the editor.
    selection: { start: input.text.length, end: input.text.length },
    onChangeDraftMessage: input.onInsert,
    onChangeSelection: () => {},
  });
  const available = enabled && voice.isAvailable;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the app-wide recorder otherwise continues after navigation, including pending permission requests
  useLayoutEffect(() => {
    if (!available || !connection) return;
    const cancel = () => session.cancel(ownerKey);
    mounted.current = true;
    const blur = navigation.addListener("blur", cancel);
    const routeChanged = navigation.addListener("state", () => {
      if (session.ownerKey === ownerKey && !current()) cancel();
    });
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") cancel();
    });
    return () => {
      mounted.current = false;
      blur();
      routeChanged();
      subscription.remove();
      cancel();
    };
  }, [available, connection, navigation, current, session, ownerKey]);

  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    messages,
  );
  return {
    available,
    active: voice.blocksSubmission,
    // A second tap on Done can land on Send when the recording row collapses.
    busyNow: () =>
      performance.now() - confirmedAt.current < 350 ||
      (session.ownerKey === ownerKey &&
        voiceInputBlocksSubmission(session.controller.currentState)),
    voice,
    presentation,
    start() {
      if (available && current()) voice.start();
    },
    stop() {
      if (session.ownerKey !== ownerKey) return;
      if (current()) {
        confirmedAt.current = performance.now();
        void voice.stop();
      } else session.cancel(ownerKey);
    },
    cancel: () => session.cancel(ownerKey),
  };
}
