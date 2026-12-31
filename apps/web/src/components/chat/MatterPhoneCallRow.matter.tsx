import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { formatPhoneNumber, type PhoneCall } from "@t3tools/contracts/matterPhone";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, PhoneIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { matterErrorText } from "../../addons/matterErrorText";

import { useMatterApiConfig } from "../../addons/matterApi";
import {
  hangUpPhoneCall,
  instructPhoneCall,
  isPhoneCallOnLine,
  onPhoneCallOpenRequest,
  takeOverPhoneCall,
  usePhoneCallSync,
  usePhoneCalls,
  usePhoneCallsLoad,
} from "../../addons/phoneApi";
import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import { usePrimaryEnvironmentId } from "../../state/environments";
import {
  attachPresenceMotion,
  type MatterPresencePhase,
  useMatterPresence,
} from "../../lib/matterPresence";
import { MatterLiveText } from "../matter/MatterLiveText";
import { toastManager } from "../ui/toast";
import { AgentElapsed } from "./AgentElapsed";

/** This thread's call that is still on the line (or with the user after Take over). */
function useLivePhoneCall(threadId: ThreadId | null): PhoneCall | null {
  const enabled = useIsAddonEnabled("matter-phone");
  usePhoneCallSync(useMatterApiConfig(), enabled);
  const calls = usePhoneCalls();
  if (!enabled || threadId === null) return null;
  let live: PhoneCall | null = null;
  for (const call of calls.values()) {
    if (call.threadId !== threadId) continue;
    if (!isPhoneCallOnLine(call)) continue;
    if (live === null || call.createdAt > live.createdAt) live = call;
  }
  return live;
}

/** The newest line, as it mounts, scrolls into view unless the user scrolled up to read. */
function followNewest(line: HTMLLIElement | null) {
  const list = line?.parentElement;
  if (list && list.dataset.follow !== "false") list.scrollTop = list.scrollHeight;
}

/** Where a live call stands, in a word or two (the row and the status bar share it). */
export function usePhoneCallStatusText(call: PhoneCall): string {
  const gt = useGT();
  // The stream dropped: the last status may be stale until it reconnects.
  if (usePhoneCallsLoad() === "error") return gt`Reconnecting…`;
  switch (call.status) {
    case "dialing":
      return gt`Dialing`;
    case "ringing":
      return gt`Ringing`;
    case "on-hold":
      return gt`On hold`;
    case "taken-over":
      // After Take over: the user's phone rings, it picked up, or it went unanswered.
      switch (call.transfer?.state) {
        case "ringing":
          return gt`Ringing your phone`;
        case "answered":
          return gt`Connected to your phone`;
        case "no-answer":
          return gt`Phone not answered`;
        case "failed":
          return gt`Transfer failed`;
        default:
          return gt`Transferred to your phone`;
      }
    default:
      return gt`On the call`;
  }
}

/** Counts from the answer; nothing while it still rings. */
function CallTimer({ call }: { readonly call: PhoneCall }) {
  // Calls are read from the primary machine, so its clock stamped them.
  const environmentId = usePrimaryEnvironmentId();
  if (call.answeredAt === null || environmentId === null) return null;
  return (
    <span data-matter-live-timer>
      <AgentElapsed
        environmentId={environmentId}
        agent={{ status: "running", startedAt: call.answeredAt, completedAt: null }}
      />
    </span>
  );
}

/**
 * A phone call this thread placed, as a live row on the composer shelf: who is being called, where
 * the call stands and its timer; open, the live transcript, the assistant's question if it asked
 * one, a line to instruct it, Take over and Hang up.
 */
function MatterPhoneCallRow({
  call,
  presence,
  onPresenceEnd,
}: {
  readonly call: PhoneCall;
  readonly presence: MatterPresencePhase;
  readonly onPresenceEnd: (phase: MatterPresencePhase) => void;
}) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const leaving = presence === "exit";
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the row when the status bar picks this call
  useEffect(
    () =>
      onPhoneCallOpenRequest(call.id, () => {
        setOpen(true);
        toggle.current?.focus();
      }),
    [call.id],
  );
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"hangup" | "takeover" | "instruct" | null>(null);
  const status = usePhoneCallStatusText(call);
  const lines = call.transcript;
  const last = lines.findLast((line) => line.speaker !== "system") ?? lines.at(-1) ?? null;
  const asking = call.pendingQuestion !== null;
  // While reconnecting, the question may already be gone; the header says so instead.
  const reconnecting = usePhoneCallsLoad() === "error";
  const expanded = open || asking;
  const [prevExpanded, setPrevExpanded] = useState(expanded);
  const [bodyEntered, setBodyEntered] = useState(false);
  if (expanded !== prevExpanded) {
    setPrevExpanded(expanded);
    if (expanded) setBodyEntered(true);
    else setBodyEntered(false);
  }
  const onLine = call.status !== "taken-over";
  // Instructions and Take over need someone on the line; until then only Hang up works.
  const answered = call.answeredAt !== null;
  const questionId = useId();
  const statusLabel = asking && !reconnecting ? gt`Asks you` : status;
  const statusLive =
    !leaving &&
    !(asking && !reconnecting) &&
    call.status !== "on-hold" &&
    call.transfer?.state !== "no-answer" &&
    call.transfer?.state !== "failed";

  const act = async (kind: "hangup" | "takeover" | "instruct", run: () => Promise<unknown>) => {
    if (busy !== null) return;
    setBusy(kind);
    try {
      await run();
      if (kind === "instruct") {
        setDraft("");
        // Answering clears the question; stay open so the focused field doesn't vanish.
        setOpen(true);
      }
    } catch (cause) {
      toastManager.add({
        type: "error",
        title:
          kind === "hangup"
            ? gt`Could not hang up`
            : kind === "takeover"
              ? gt`Could not take over the call`
              : gt`Could not send the instruction`,
        description: matterErrorText(cause),
      });
    }
    setBusy(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    // A reply sent while reconnecting could answer a question the call has moved past; the draft waits.
    if (config === null || !text || reconnecting) return;
    // Pin the row open first: the answer clears the question, which would fold it under the field.
    setOpen(true);
    void act("instruct", () => instructPhoneCall(config, call.id, text));
  };

  const hangUp = (
    <button
      type="button"
      data-matter-phone-hangup
      disabled={config === null || busy !== null}
      onClick={() => config && void act("hangup", () => hangUpPhoneCall(config, call.id))}
    >
      <PhoneIcon aria-hidden />
      {busy === "hangup" ? <T>Hanging up…</T> : <T>Hang up</T>}
    </button>
  );

  return (
    <div
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : leaving ? "close" : null,
          presence === "enter" ? "mpc-open" : "mpc-close",
          presence === "enter" || leaving ? () => onPresenceEnd(presence) : undefined,
          presence === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      data-matter-phone-wrap=""
      data-presence={presence === "steady" ? undefined : presence}
      data-matter-height-self={presence === "steady" ? undefined : ""}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && presence !== "steady") {
          onPresenceEnd(presence);
        }
      }}
    >
      <div
        data-matter-phone-call
        data-status={call.status}
        data-expanded={expanded ? "true" : "false"}
        aria-label={leaving ? undefined : gt`Phone call to ${{ name: call.recipientName }}`}
        role={leaving ? undefined : "region"}
      >
        <div data-matter-phone-head>
          <button
            ref={toggle}
            type="button"
            data-matter-phone-toggle
            aria-expanded={expanded}
            // A waiting question keeps the row open until it is answered.
            aria-disabled={asking || undefined}
            onClick={() => {
              if (!asking) setOpen((value) => !value);
            }}
          >
            <span data-matter-phone-glyph aria-hidden>
              <PhoneIcon />
            </span>
            <span data-matter-live-line-title>{call.recipientName}</span>
            <MatterLiveText
              data-matter-phone-status=""
              data-tone={asking && !reconnecting ? "needs" : undefined}
              text={statusLabel}
              live={statusLive}
              hold={leaving}
            />
            {/* A problem on a call still up (its hang-up didn't go through) shows while folded, and is read. */}
            {!expanded && (call.error ?? last) !== null ? (
              <MatterLiveText
                data-matter-live-line-step=""
                aria-hidden={call.error === null || undefined}
                text={call.error ?? last!.text}
                hold={leaving}
              />
            ) : null}
            <CallTimer call={call} />
            {asking ? null : expanded ? (
              <ChevronDownIcon aria-hidden data-matter-live-chevron />
            ) : (
              <ChevronUpIcon aria-hidden data-matter-live-chevron />
            )}
          </button>
        </div>
        {expanded ? (
          <div data-matter-phone-body data-enter={bodyEntered || undefined}>
            {/* Before anyone answers there is nothing to read; the footer says it is waiting. */}
            {answered || lines.length > 0 ? (
              <ol
                data-matter-phone-transcript
                aria-label={gt`Live transcript`}
                onScroll={(event) => {
                  const list = event.currentTarget;
                  list.dataset.follow = String(
                    list.scrollHeight - list.scrollTop - list.clientHeight < 24,
                  );
                  // Fades the top edge while earlier lines sit above it.
                  list.dataset.scrolled = String(list.scrollTop > 0);
                }}
              >
                {lines.length === 0 ? (
                  <li data-speaker="system">
                    <T>Listening…</T>
                  </li>
                ) : (
                  lines.map((line, index) => {
                    // A speaker's name leads each run of their lines; an event between lines starts a new run.
                    const showWho =
                      line.speaker !== "system" && lines[index - 1]?.speaker !== line.speaker;
                    return (
                      <li
                        // oxlint-disable-next-line react/no-array-index-key -- the transcript is append-only and its lines carry no id
                        key={`${line.at}-${index}`}
                        ref={index === lines.length - 1 ? followNewest : undefined}
                        data-speaker={line.speaker}
                        data-run-start={showWho || undefined}
                      >
                        {line.speaker === "system" ? null : (
                          <span data-matter-phone-who aria-hidden={!showWho || undefined}>
                            {showWho ? (
                              line.speaker === "assistant" ? (
                                <T>Assistant</T>
                              ) : (
                                call.recipientName
                              )
                            ) : null}
                          </span>
                        )}
                        <span>{line.text}</span>
                      </li>
                    );
                  })
                )}
              </ol>
            ) : null}
            {asking ? (
              <p data-matter-phone-question id={questionId}>
                {call.pendingQuestion}
              </p>
            ) : null}
            <div data-matter-phone-actions>
              {!answered ? (
                <span data-matter-phone-note>
                  <T>Waiting for an answer…</T>
                </span>
              ) : onLine ? (
                <form data-matter-phone-instruct onSubmit={submit}>
                  <input
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    placeholder={
                      asking ? gt`Answer the assistant` : gt`Tell the assistant something`
                    }
                    aria-label={
                      asking ? gt`Answer the assistant` : gt`Instruction for the assistant`
                    }
                    aria-describedby={asking ? questionId : undefined}
                    // Read-only, not disabled, while sending: a disabled field drops keyboard focus.
                    readOnly={busy === "instruct"}
                    maxLength={2000}
                  />
                  <button
                    type="submit"
                    data-matter-phone-send
                    disabled={!draft.trim() || busy !== null || reconnecting}
                  >
                    <T>Send</T>
                  </button>
                </form>
              ) : (
                <span
                  data-matter-phone-note
                  data-tone={
                    call.transfer?.state === "no-answer" || call.transfer?.state === "failed"
                      ? "needs"
                      : undefined
                  }
                  role="status"
                >
                  {call.transfer?.state === "answered"
                    ? gt`Your phone picked up and the assistant has left. If it went to voicemail, hang up here.`
                    : call.transfer?.state === "no-answer"
                      ? gt`Your phone wasn't answered. The assistant had left, so the call is ending.`
                      : call.transfer?.state === "failed"
                        ? gt`The transfer didn't go through. The assistant had left, so the call is ending.`
                        : call.transfer
                          ? gt`Answer ${{ number: formatPhoneNumber(call.transfer.to) }} to join. The assistant has left; if you don't answer, the call ends.`
                          : gt`Transferred to your phone. The assistant has left; if you don't answer, the call ends.`}
                </span>
              )}
              {answered && onLine ? (
                <button
                  type="button"
                  data-matter-phone-takeover
                  disabled={config === null || busy !== null}
                  onClick={() =>
                    config && void act("takeover", () => takeOverPhoneCall(config, call.id))
                  }
                >
                  {busy === "takeover" ? <T>Calling you…</T> : <T>Take over</T>}
                </button>
              ) : null}
              {hangUp}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ThreadPhoneCallPresence({ call }: { readonly call: PhoneCall | null }) {
  const [saved, setSaved] = useState<PhoneCall | null>(call);
  if (call !== null && saved !== call) setSaved(call);
  const presence = useMatterPresence(call !== null ? [call] : [], (item) => item.id);
  const entry = presence.entries[0];
  if (entry === undefined) return null;
  const shown = entry.phase === "exit" && saved?.id === entry.key ? saved : entry.item;
  return (
    <MatterPhoneCallRow
      key={entry.key}
      call={shown}
      presence={entry.phase}
      onPresenceEnd={(phase) =>
        phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
      }
    />
  );
}

/** The shelf's call row for a thread; nothing while the add-on is off or no call is live. */
export function MatterThreadPhoneCall({ threadId }: { readonly threadId: ThreadId }) {
  const call = useLivePhoneCall(threadId);
  return <ThreadPhoneCallPresence key={threadId} call={call} />;
}
