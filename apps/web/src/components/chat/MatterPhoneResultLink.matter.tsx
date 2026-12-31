import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { phoneResultCallId, type PhoneCall } from "@t3tools/contracts/matterPhone";
import { T, useGT } from "gt-react";
import { PhoneIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useMatterApiConfig, type MatterApiConfig } from "../../addons/matterApi";
import { fetchPhoneCall, usePhoneCallSync, usePhoneCalls } from "../../addons/phoneApi";
import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import { onDemand } from "../../lib/matterOnDemand";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { Button } from "../ui/button";

const PhoneCallRecordDialog = onDemand(() =>
  import("./MatterPhoneCallRecord.matter").then((module) => module.PhoneCallRecordDialog),
);

/**
 * Under the message a finished call leaves in its thread: a way back to the call's record
 * (outcome, summary, recording, transcript) once the live row has gone with the call. Nothing
 * under any other message, or while the add-on is off or the server no longer lists the call.
 */
export function MatterPhoneResultLink(props: {
  readonly environmentId: EnvironmentId;
  readonly messageId: string;
}) {
  const callId = phoneResultCallId(props.messageId);
  return callId === null ? null : (
    <PhoneResultLink environmentId={props.environmentId} callId={callId} />
  );
}

function PhoneResultLink(props: {
  readonly environmentId: EnvironmentId;
  readonly callId: string;
}) {
  const gt = useGT();
  // The live store follows the primary machine; a thread on a linked one asks that machine.
  const onPrimary = props.environmentId === usePrimaryEnvironmentId();
  const enabled = useIsAddonEnabled("matter-phone");
  const config = useMatterApiConfig(props.environmentId);
  usePhoneCallSync(onPrimary ? config : null, enabled);
  const listed = usePhoneCalls().get(props.callId);
  const linked = useLinkedMachineCall(onPrimary ? null : config, props.callId);
  const call = onPrimary ? (enabled ? listed : undefined) : (linked.call ?? undefined);
  const [open, setOpen] = useState(false);
  if (config === null || call === undefined) return null;
  return (
    <div className="flex justify-end pe-1 pt-1" data-matter-phone-result="">
      <Button
        size="xs"
        variant="ghost"
        aria-label={gt`View call with ${{ name: call.recipientName }}`}
        onClick={() => {
          setOpen(true);
          linked.reread();
        }}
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

/**
 * The call as a linked machine has it; null until (or unless) it answers. `reread` asks again
 * (when its record opens), so a record corrected since is the one shown.
 */
function useLinkedMachineCall(config: MatterApiConfig | null, callId: string) {
  const [call, setCall] = useState<PhoneCall | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the record from the machine that placed the call, which the primary machine's call stream doesn't carry
  useEffect(() => {
    if (config === null) return;
    const controller = new AbortController();
    void fetchPhoneCall(config, callId, controller.signal).then((found) => {
      if (!controller.signal.aborted) setCall(found);
    });
    return () => controller.abort();
  }, [config, callId]);
  const reread = () => {
    if (config === null) return;
    // A failed re-read keeps the record already shown.
    void fetchPhoneCall(config, callId, new AbortController().signal).then(
      (found) => found !== null && setCall(found),
    );
  };
  return { call: config === null ? null : call, reread };
}
