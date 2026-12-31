import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { insertMatterRoomDictation } from "@t3tools/contracts/matterBotRooms";
import { useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { useId, useLayoutEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";

import { readComposerDraftPrompt, useComposerDraftStore } from "../../../composerDraftStore";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { useDictationShortcut } from "../../../speech/useDictationShortcut";
import { useEnvironmentSpeechInput } from "../../../speech/useEnvironmentSpeechInput";
import {
  bindAudioGrant,
  useAudioChoice,
  useCleanupGrant,
  readCleanupGrant,
} from "../../../speech/voiceConsent";
import { primaryServerKeybindingsAtom } from "../../../state/server";
import {
  environmentSession,
  readPreparedConnection,
  sessionHasScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../state/session";
import { roomSends } from "./matterBotRoomView";

type Selection = { readonly start: number; readonly end: number };

export function roomDictationDraft(
  target: ScopedThreadRef,
  field: Pick<HTMLTextAreaElement, "value" | "selectionStart" | "selectionEnd">,
  current: () => boolean,
  inserted: (text: string, selection: Selection) => void,
) {
  const initial = { text: field.value, start: field.selectionStart, end: field.selectionEnd };
  return {
    readDraft: () => ({
      text: field.value,
      selection: { start: field.selectionStart, end: field.selectionEnd },
    }),
    commitDraft: (text: string) => {
      const value = field.value;
      // A store edit can precede the render that updates the field the controller just read.
      if (!current() || readComposerDraftPrompt(target) !== value) return;
      // Where the speech went is read from the texts: the selection the controller returns is the
      // user's own caret, which moves while they talk.
      const spliced = (from: number, to: number) =>
        text.length >= from + value.length - to &&
        text.startsWith(value.slice(0, from)) &&
        text.endsWith(value.slice(to));
      let start = initial.end;
      let end = start;
      if (!spliced(start, end)) {
        start = 0;
        while (start < value.length && value[start] === text[start]) start += 1;
        end = start;
      }
      if (!spliced(start, end)) {
        if (value !== initial.text || !spliced(initial.start, initial.end)) return;
        ({ start, end } = initial);
      }
      const next = insertMatterRoomDictation(
        value,
        text.slice(start, text.length - (value.length - end)),
        start,
        end,
      );
      inserted(next.text, { start: next.cursor, end: next.cursor });
      useComposerDraftStore.getState().setPrompt(target, next.text);
    },
  };
}

export function useRoomDictation({
  draftRef,
  input,
  controls,
  sendKey,
  disabled,
  current,
  onInsert,
}: {
  draftRef: ScopedThreadRef;
  input: RefObject<HTMLTextAreaElement | null>;
  controls: RefObject<HTMLDivElement | null>;
  sendKey: string;
  disabled: boolean;
  current: () => boolean;
  onInsert: (caret: number) => void;
}) {
  const router = useRouter();
  const editor = useId();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const selection = useRef<{ text: string; range: Selection } | null>(null);
  const active = useRef<ReturnType<typeof roomDictationDraft> | null>(null);
  const host = Option.getOrNull(usePreparedConnection(draftRef.environmentId));
  const choice = useAudioChoice();
  const grant = choice === "off" ? null : choice;
  const destination =
    grant && grant.destination.kind !== "device" ? grant.destination.environmentId : null;
  const connection = Option.getOrNull(usePreparedConnection(destination));
  const sessionId = useEnvironmentSessionId(destination);
  const cleanup = useCleanupGrant();
  const ownsFocus = (node: EventTarget | null) =>
    node instanceof Node && (node === input.current || controls.current?.contains(node) === true);
  const speech = useEnvironmentSpeechInput({
    environmentId: draftRef.environmentId,
    ownerKey: `room-dictation:${sendKey}:${editor}`,
    disabled,
    offerSetup: false,
    readDraft: () => active.current?.readDraft() ?? { text: "", selection: { start: 0, end: 0 } },
    commitDraft: (text) => active.current?.commitDraft(text),
  });
  const enabled = !disabled && speech.available;
  const cancel = useStableCallback(() => {
    if (!active.current) return;
    active.current = null;
    speech.cancel();
  });
  const start = useStableCallback(async () => {
    const field = input.current;
    if (!enabled || !field || !grant) return;
    const consent = bindAudioGrant(grant.id);
    const valid = () => {
      if (
        input.current !== field ||
        document.hidden ||
        !document.hasFocus() ||
        !current() ||
        roomSends.has(sendKey) ||
        readPreparedConnection(draftRef.environmentId) !== host ||
        !consent() ||
        cleanup !== readCleanupGrant()
      )
        return false;
      if (!destination) return true;
      const session = appAtomRegistry.get(environmentSession.sessionStateAtom(destination));
      return (
        connection !== null &&
        readPreparedConnection(destination) === connection &&
        session._tag === "Success" &&
        session.value.sessionId === sessionId &&
        sessionHasScope(session, AuthOrchestrationOperateScope)
      );
    };
    if (!valid()) return;
    field.focus({ preventScroll: true });
    if (!ownsFocus(document.activeElement)) return;
    active.current = roomDictationDraft(
      draftRef,
      field,
      () => valid() && ownsFocus(document.activeElement),
      (text, range) => {
        active.current = null;
        selection.current = { text, range };
        onInsert(range.start);
      },
    );
    await speech.start();
  });
  // Keyboard activation removes the focused pill button. Keep focus in this draft as it disappears.
  const focusField = () => {
    if (controls.current?.contains(document.activeElement))
      input.current?.focus({ preventScroll: true });
  };
  const actions = {
    ...speech,
    start,
    stop: () => {
      if (!active.current || !ownsFocus(document.activeElement)) return Promise.resolve();
      focusField();
      return speech.stop();
    },
    cancel: () => {
      focusField();
      cancel();
    },
    skipPostProcessing: () => {
      focusField();
      speech.skipPostProcessing();
    },
  };
  const shortcutLabel = useDictationShortcut({
    keybindings,
    speech: actions,
    disabled,
    terminalOpen: false,
    modelPickerOpen: false,
    targetRef: input,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the room's nonpersistent recording ends with either connection, grant, or page
  useLayoutEffect(() => {
    if (!enabled) return;
    const lifetime = new AbortController();
    const onVisibility = () => {
      if (document.hidden) cancel();
    };
    const unsubscribe = router.subscribe("onBeforeLoad", ({ fromLocation, toLocation }) => {
      if (fromLocation?.href !== toLocation.href) cancel();
    });
    const options = { signal: lifetime.signal };
    window.addEventListener("blur", cancel, options);
    window.addEventListener("pagehide", cancel, options);
    document.addEventListener("visibilitychange", onVisibility, options);
    return () => {
      unsubscribe();
      lifetime.abort();
      cancel();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- invalidate even a pending start before a different session or consent can use it
  }, [router, cancel, enabled, sendKey, host, connection, sessionId, grant?.id, cleanup]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- revocation can come after the recording track has closed, while transcription is pending
  useLayoutEffect(() => {
    if (!speech.blocksSubmission || speech.preparing || !navigator.permissions) return;
    const lifetime = new AbortController();
    void navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((status) => {
        if (lifetime.signal.aborted) return;
        if (status.state === "denied") return cancel();
        status.addEventListener(
          "change",
          () => {
            if (status.state !== "granted") cancel();
          },
          { signal: lifetime.signal },
        );
      })
      .catch(() => undefined);
    return () => lifetime.abort();
  }, [speech.blocksSubmission, speech.preparing, cancel]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restore the caret only in the still-focused editor after React applies the prompt
  useLayoutEffect(() => {
    const pending = selection.current;
    if (!pending) return;
    selection.current = null;
    const field = input.current;
    if (field?.value !== pending.text || !ownsFocus(document.activeElement)) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(pending.range.start, pending.range.end);
  });
  return {
    onBlur: (next: EventTarget | null) => {
      if (!speech.setup.open && !ownsFocus(next)) cancel();
    },
    speech: {
      ...actions,
      ownerKey: `room-dictation:${sendKey}:${editor}`,
      shortcutLabel,
      setup: {
        ...speech.setup,
        startRecording: () => {
          flushSync(() => speech.setup.setOpen(false));
          return start();
        },
      },
    },
  };
}
