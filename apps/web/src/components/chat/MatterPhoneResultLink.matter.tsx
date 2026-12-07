/* oxlint-disable shadcn/no-unknown-classes -- `mk-pill` comes from the fork kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import { formatPhoneNumber, phoneResultCallId, type PhoneCall } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { PhoneIcon } from "lucide-react";
import { useState } from "react";

import { useMatterApiConfig, type MatterApiConfig } from "../../addons/matterApi";
import { usePhoneCallSync, usePhoneCalls } from "../../addons/phoneApi";
import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import {
  callDuration,
  outcomePill,
  PhoneCallRecording,
  PhoneCallTranscript,
} from "../bots/matter/MatterBotCalls";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

/**
 * Under the message a finished call leaves in its thread: a way back to the call's record
 * (outcome, summary, recording, transcript) once the live row has gone with the call. Nothing
 * under any other message, or while the add-on is off or the server no longer lists the call.
 */
export function MatterPhoneResultLink({ messageId }: { readonly messageId: string }) {
  const callId = phoneResultCallId(messageId);
  return callId === null ? null : <PhoneResultLink callId={callId} />;
}

function PhoneResultLink({ callId }: { readonly callId: string }) {
  const gt = useGT();
  const enabled = useIsAddonEnabled("matter-phone");
  const config = useMatterApiConfig();
  usePhoneCallSync(config, enabled);
  const call = usePhoneCalls().get(callId);
  const [open, setOpen] = useState(false);
  if (!enabled || config === null || call === undefined) return null;
  return (
    <div className="flex justify-end pe-1 pt-1" data-matter-phone-result="">
      <Button
        size="xs"
        variant="ghost"
        aria-label={gt`View call with ${{ name: call.recipientName }}`}
        onClick={() => setOpen(true)}
      >
        <PhoneIcon aria-hidden />
        <T context="link under a finished phone call's message in a thread">View call</T>
      </Button>
      {open ? (
        <PhoneCallRecordDialog config={config} call={call} onClose={() => setOpen(false)} />
      ) : null}
    </div>
  );
}

function PhoneCallRecordDialog(props: {
  readonly config: MatterApiConfig;
  readonly call: PhoneCall;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const { call } = props;
  const pill = call.outcome === null ? null : outcomePill({ ...call, outcome: call.outcome });
  const when = new Date(call.createdAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <Dialog open onOpenChange={(next) => !next && props.onClose()}>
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
