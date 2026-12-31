/* oxlint-disable shadcn/no-unknown-classes -- `mk-pill` comes from the fork kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import {
  formatPhoneNumber,
  isPhoneCallHungUpByUser,
  type PhoneCall,
  type PhoneCallOutcome,
  type PhoneTransferState,
} from "@t3tools/contracts/matterPhone";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import {
  isPhoneCallOnLine,
  fetchPhoneRecording,
  usePhoneCallSync,
  usePhoneCalls,
  usePhoneCallsLoad,
} from "../../../addons/phoneApi";
import { WorkspacePageContainer } from "../../WorkspacePageContainer";
import { SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { Skeleton } from "../../ui/skeleton";

const OUTCOME_LABELS: Record<PhoneCallOutcome, string | Msg> = {
  success: msg({ context: "phone call outcome" })`Done`,
  partial: msg({ context: "phone call outcome" })`Partly done`,
  failed: msg({ context: "phone call outcome" })`Failed`,
  "no-answer": msg({ context: "phone call outcome" })`No answer`,
  busy: msg({ context: "phone call outcome" })`Busy`,
  voicemail: msg({ context: "phone call outcome" })`Voicemail`,
  canceled: msg({ context: "phone call outcome" })`Canceled`,
  "taken-over": msg({ context: "phone call outcome" })`Transferred to you`,
};
const HUNG_UP_LABEL = msg({ context: "phone call outcome" })`You hung up`;

const OUTCOME_TONES: Partial<Record<PhoneCallOutcome, string>> = {
  success: "success",
  partial: "warning",
  failed: "danger",
};

/** After Take over: whether the user's phone was answered, when the call's record says. */
const TRANSFER_LABELS: Partial<Record<PhoneTransferState, string | Msg>> = {
  // The provider's "answered" is the phone picking up, which a voicemail does too.
  answered: msg({ context: "phone call outcome" })`Connected to your phone`,
  "no-answer": msg({
    context: "phone call outcome: the user's phone did not answer the transfer",
  })`Transfer not answered`,
  failed: msg({ context: "phone call outcome" })`Transfer failed`,
};

const TRANSFER_TONES: Partial<Record<PhoneTransferState, string>> = {
  "no-answer": "warning",
  failed: "danger",
};

/**
 * A finished call's pill: its outcome; for a call the user took over, how the transfer went; and
 * for one they hung up, that, in place of "partly done".
 */
export const outcomePill = (call: PhoneCall & { readonly outcome: PhoneCallOutcome }) => {
  if (isPhoneCallHungUpByUser(call)) return { label: HUNG_UP_LABEL, tone: undefined };
  const transfer = call.outcome === "taken-over" ? call.transfer?.state : undefined;
  return {
    label: (transfer && TRANSFER_LABELS[transfer]) ?? OUTCOME_LABELS[call.outcome],
    tone: transfer ? TRANSFER_TONES[transfer] : OUTCOME_TONES[call.outcome],
  };
};

export const callDuration = (call: PhoneCall) => {
  if (call.answeredAt === null || call.endedAt === null) return null;
  const seconds = Math.max(
    0,
    Math.round((Date.parse(call.endedAt) - Date.parse(call.answeredAt)) / 1000),
  );
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** The bot's phone calls, newest first: outcome, summary, transcript and recording. */
export function MatterBotCalls({ config, botId }: { config: MatterApiConfig; botId: string }) {
  const gt = useGT();
  usePhoneCallSync(config, true);
  const load = usePhoneCallsLoad();
  const calls = [...usePhoneCalls().values()]
    .filter((call) => call.botId === botId)
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <div data-mla-settings="" className="flex min-h-0 flex-1 flex-col">
      <div className="topbar-scroll-fade flex-1 overflow-y-auto" data-settings-page-scroll="">
        <WorkspacePageContainer width="readable" className="gap-8">
          <SettingsSection title={gt`Calls`}>
            {calls.length === 0 && load === "loading" ? (
              <ul
                className="flex flex-col divide-y divide-border"
                aria-busy="true"
                aria-label={gt`Loading calls`}
              >
                {[0, 1, 2].map((row) => (
                  <li key={row} className="flex items-center gap-2 px-4 py-3.5">
                    <Skeleton className="size-3.5" />
                    <Skeleton className="h-3.5 w-28" />
                    <Skeleton className="h-3 w-40" />
                    <Skeleton shape="pill" className="ms-auto h-5 w-14" />
                  </li>
                ))}
              </ul>
            ) : calls.length === 0 && load === "error" ? (
              <p className="px-4 py-3 text-muted-foreground text-sm" role="status">
                <T>Calls couldn't be loaded. Matter keeps trying in the background.</T>
              </p>
            ) : calls.length === 0 ? (
              <p className="px-4 py-3 text-muted-foreground text-sm">
                <T>
                  No calls yet. Calls this bot places appear here with their transcript and
                  recording.
                </T>
              </p>
            ) : (
              <>
                {load === "error" ? (
                  <p className="px-4 pt-3 text-muted-foreground text-xs" role="status">
                    <T>Reconnecting… These calls may be out of date.</T>
                  </p>
                ) : null}
                <ul className="flex flex-col divide-y divide-border" data-matter-bot-calls="">
                  {calls.map((call) => (
                    <CallRow key={call.id} config={config} call={call} />
                  ))}
                </ul>
              </>
            )}
          </SettingsSection>
        </WorkspacePageContainer>
      </div>
    </div>
  );
}

function CallRow({ config, call }: { config: MatterApiConfig; call: PhoneCall }) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const length = callDuration(call);
  // Nothing to open on a call that left no transcript or recording (no answer, busy).
  const hasDetails = call.transcript.length > 0 || call.hasRecording;
  // An unfinished call that is no longer on the line (Matter restarted mid-call) reads Ended.
  const live = isPhoneCallOnLine(call);
  const pill = call.outcome === null ? null : outcomePill({ ...call, outcome: call.outcome });
  const when = new Date(call.createdAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <li className="flex flex-col gap-2 px-4 py-3" data-matter-bot-call={call.id}>
      <button
        type="button"
        className="flex min-w-0 items-baseline gap-2 text-start disabled:cursor-default"
        aria-expanded={hasDetails ? open : undefined}
        disabled={!hasDetails}
        onClick={() => setOpen((value) => !value)}
      >
        {!hasDetails ? (
          <span aria-hidden className="size-3.5 shrink-0" />
        ) : open ? (
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 self-center opacity-60" />
        ) : (
          <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 self-center opacity-60" />
        )}
        <span className="truncate font-medium text-sm">{call.recipientName}</span>
        <span className="min-w-0 truncate text-muted-foreground text-xs tabular-nums">
          {[formatPhoneNumber(call.to), when, length].filter(Boolean).join(" · ")}
        </span>
        <span
          className="mk-pill ms-auto shrink-0"
          data-dot=""
          data-tone={pill ? pill.tone : live ? "accent" : undefined}
        >
          {pill
            ? m(pill.label)
            : live
              ? gt({ context: "phone call outcome" })`Live`
              : gt({ context: "phone call outcome" })`Ended`}
        </span>
      </button>
      {call.summary ? <p className="text-sm">{call.summary}</p> : null}
      {call.error ? <p className="text-destructive-foreground text-xs">{call.error}</p> : null}
      {open && hasDetails ? (
        <div className="flex flex-col gap-3">
          {call.hasRecording ? <PhoneCallRecording config={config} callId={call.id} /> : null}
          <PhoneCallTranscript call={call} />
        </div>
      ) : null}
    </li>
  );
}

/** A finished call's transcript, each turn led by its speaker. */
export function PhoneCallTranscript({ call }: { call: PhoneCall }) {
  const gt = useGT();
  return (
    <ol className="flex flex-col gap-1 text-xs" aria-label={gt`Transcript`}>
      {call.transcript.map((line, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- the transcript is append-only and its lines carry no id
        <li key={`${line.at}-${index}`} className="flex gap-2">
          <span className="w-24 shrink-0 truncate text-muted-foreground">
            {/* A speaker's name leads each turn, as in the live row. */}
            {call.transcript[index - 1]?.speaker === line.speaker
              ? ""
              : line.speaker === "assistant"
                ? gt`Assistant`
                : line.speaker === "other"
                  ? call.recipientName
                  : ""}
          </span>
          <span className={line.speaker === "system" ? "text-muted-foreground" : undefined}>
            {line.text}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Loads the recording when the row opens; the route needs Matter's auth, so it plays from a blob. */
export function PhoneCallRecording({
  config,
  callId,
}: {
  config: MatterApiConfig;
  callId: string;
}) {
  const gt = useGT();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the authenticated recording and owns its object URL
  useEffect(() => {
    let current: string | null = null;
    let live = true;
    void fetchPhoneRecording(config, callId)
      .then((objectUrl) => {
        current = objectUrl;
        if (live) setUrl(objectUrl);
        else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (current) URL.revokeObjectURL(current);
    };
  }, [config, callId]);
  if (failed)
    return (
      <p className="text-muted-foreground text-xs">
        <T>The recording couldn't be loaded.</T>
      </p>
    );
  if (url === null)
    return (
      <p className="text-muted-foreground text-xs" role="status">
        <T>Loading recording…</T>
      </p>
    );
  return (
    <div className="flex items-center gap-2">
      <audio controls src={url} className="h-8 min-w-0 flex-1" aria-label={gt`Call recording`} />
      <Button size="xs" variant="ghost" render={<a href={url} download={`call-${callId}.wav`} />}>
        <T>Download</T>
      </Button>
    </div>
  );
}
