/* oxlint-disable shadcn/no-unknown-classes -- `mk-pill` comes from the fork kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import { formatPhoneNumber, type PhoneCall } from "@t3tools/contracts/matterPhone";
import { useMessages } from "gt-react";

import type { MatterApiConfig } from "../../addons/matterApi";
import { useOpenAfterMount } from "../../lib/matterOnDemand";
import {
  callDuration,
  outcomePill,
  PhoneCallRecording,
  PhoneCallTranscript,
} from "../bots/matter/MatterBotCalls";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

/** A finished call's record: outcome, summary, recording and transcript. */
export function PhoneCallRecordDialog(props: {
  readonly config: MatterApiConfig;
  readonly call: PhoneCall;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const open = useOpenAfterMount(true);
  const { call } = props;
  const pill = call.outcome === null ? null : outcomePill({ ...call, outcome: call.outcome });
  const when = new Date(call.createdAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <Dialog open={open} onOpenChange={(next) => !next && props.onClose()}>
      <DialogPopup className="max-w-lg" data-matter-phone-record="">
        <DialogHeader>
          <DialogTitle>{call.recipientName}</DialogTitle>
          <DialogDescription>
            {[formatPhoneNumber(call.to), when, callDuration(call)].filter(Boolean).join(" · ")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            {pill ? (
              <span className="mk-pill self-start" data-dot="" data-tone={pill.tone}>
                {m(pill.label)}
              </span>
            ) : null}
            {call.summary ? <p className="text-sm">{call.summary}</p> : null}
            {call.error ? (
              <p className="text-destructive-foreground text-xs">{call.error}</p>
            ) : null}
            {call.hasRecording ? (
              <PhoneCallRecording config={props.config} callId={call.id} />
            ) : null}
            {call.transcript.length > 0 ? <PhoneCallTranscript call={call} /> : null}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
