import { isPhoneCallLive, type PhoneCall, type ThreadId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, PhoneIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { useMatterApiConfig } from "../../addons/matterApi";
import {
  hangUpPhoneCall,
  instructPhoneCall,
  takeOverPhoneCall,
  usePhoneCallSync,
  usePhoneCalls,
} from "../../addons/phoneApi";
import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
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
    if (!isPhoneCallLive(call) && !(call.status === "taken-over" && call.endedAt === null))
      continue;
    if (live === null || call.createdAt > live.createdAt) live = call;
  }
  return live;
}

/** The newest line, as it mounts, scrolls into view unless the user scrolled up to read. */
function followNewest(line: HTMLLIElement | null) {
  const list = line?.parentElement;
  if (list && list.dataset.follow !== "false") list.scrollTop = list.scrollHeight;
}

function useStatusText(call: PhoneCall): string {
  const gt = useGT();
  switch (call.status) {
    case "dialing":
      return gt`Dialing`;
    case "ringing":
      return gt`Ringing`;
    case "on-hold":
      return gt`On hold`;
    case "taken-over":
      return gt`With you`;
    default:
      return gt`On the call`;
  }
}

function CallTimer({ call }: { readonly call: PhoneCall }) {
  return (
    <span data-matter-live-timer>
      <AgentElapsed
        agent={{
          status: "running",
          startedAt: call.answeredAt ?? call.createdAt,
          completedAt: null,
        }}
      />
    </span>
  );
}

/**
 * A phone call this thread placed, as a live row on the composer shelf: who is being called, where
 * the call stands and its timer; open, the live transcript, the assistant's question if it asked
 * one, a line to instruct it, Take over and Hang up.
 */
function MatterPhoneCallRow({ call }: { readonly call: PhoneCall }) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"hangup" | "takeover" | "instruct" | null>(null);
  const status = useStatusText(call);
  const lines = call.transcript;
  const last = lines.findLast((line) => line.speaker !== "system") ?? lines.at(-1) ?? null;
  const asking = call.pendingQuestion !== null;
  const expanded = open || asking;
  const onLine = call.status !== "taken-over";

  const act = async (kind: "hangup" | "takeover" | "instruct", run: () => Promise<unknown>) => {
    if (busy !== null) return;
    setBusy(kind);
    try {
      await run();
      if (kind === "instruct") setDraft("");
    } catch (cause) {
      toastManager.add({
        type: "error",
        title:
          kind === "hangup"
            ? gt`Could not hang up`
            : kind === "takeover"
              ? gt`Could not take over the call`
              : gt`Could not send the instruction`,
        description: cause instanceof Error ? cause.message : undefined,
      });
    }
    setBusy(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (config === null || !text) return;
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
      data-matter-phone-call
      data-status={call.status}
      data-expanded={expanded ? "true" : "false"}
      aria-label={gt`Phone call to ${{ name: call.recipientName }}`}
      role="region"
    >
      <div data-matter-phone-head>
        <button
          type="button"
          data-matter-phone-toggle
          aria-expanded={expanded}
          disabled={asking}
          onClick={() => setOpen((value) => !value)}
        >
          <span data-matter-phone-glyph aria-hidden>
            <PhoneIcon />
          </span>
          <span data-matter-live-line-title>{call.recipientName}</span>
          <span data-matter-phone-status data-tone={asking ? "needs" : undefined}>
            {asking ? <T>Asks you</T> : status}
          </span>
          {!expanded && last !== null ? (
            <span data-matter-live-line-step aria-hidden>
              {last.text}
            </span>
          ) : null}
          <CallTimer call={call} />
          {asking ? null : expanded ? (
            <ChevronDownIcon aria-hidden data-matter-live-chevron />
          ) : (
            <ChevronUpIcon aria-hidden data-matter-live-chevron />
          )}
        </button>
        {expanded ? null : hangUp}
      </div>
      {expanded ? (
        <div data-matter-phone-body>
          <ol
            data-matter-phone-transcript
            aria-live="polite"
            aria-label={gt`Live transcript`}
            onScroll={(event) => {
              const list = event.currentTarget;
              list.dataset.follow = String(
                list.scrollHeight - list.scrollTop - list.clientHeight < 24,
              );
            }}
          >
            {lines.length === 0 ? (
              <li data-speaker="system">
                {call.status === "dialing" || call.status === "ringing" ? (
                  <T>Waiting for an answer…</T>
                ) : (
                  <T>Listening…</T>
                )}
              </li>
            ) : (
              lines.map((line, index) => {
                // A speaker's name leads each run of their lines, not every fragment.
                const previous = lines.slice(0, index).findLast((l) => l.speaker !== "system");
                const showWho = line.speaker !== "system" && previous?.speaker !== line.speaker;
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
          {asking ? (
            <p data-matter-phone-question role="status">
              <span data-tone="needs">
                <T>The assistant asks:</T>
              </span>{" "}
              {call.pendingQuestion}
            </p>
          ) : null}
          <div data-matter-phone-actions>
            {onLine ? (
              <form data-matter-phone-instruct onSubmit={submit}>
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder={asking ? gt`Answer the assistant` : gt`Tell the assistant something`}
                  aria-label={asking ? gt`Answer the assistant` : gt`Instruction for the assistant`}
                  disabled={busy === "instruct"}
                  maxLength={2000}
                />
                <button
                  type="submit"
                  data-matter-phone-send
                  disabled={!draft.trim() || busy !== null}
                >
                  <T>Send</T>
                </button>
              </form>
            ) : (
              <span data-matter-phone-note>
                <T>Your phone is ringing. The assistant has left the call.</T>
              </span>
            )}
            {onLine ? (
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
  );
}

/** The shelf's call row for a thread; nothing while the add-on is off or no call is live. */
export function MatterThreadPhoneCall({ threadId }: { readonly threadId: ThreadId }) {
  const call = useLivePhoneCall(threadId);
  return call === null ? null : <MatterPhoneCallRow key={call.id} call={call} />;
}
