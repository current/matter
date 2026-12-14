/* oxlint-disable shadcn/no-unknown-classes -- the `mbs-*` and `mk-*` classes come from the fork stylesheets matter/bot-stage.css and matter/kit.css, which load outside Tailwind. */
import type { MatterBotComputerStep } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { HandIcon } from "lucide-react";
import { useState } from "react";

import type { MatterApiConfig } from "../../../../addons/matterApi";
import { formatHeld } from "./MatterBotActivityTrail";
import { computerReceipts } from "./matterBotStage.logic";
import { matterBotStageApi, usePoll } from "./matterBotStageData";

/**
 * Give-backs since `since` (ISO), oldest first, for a chat to place in its timeline by `at`.
 * Polls every 10 seconds while `active`. Control changes are per bot, not per chat.
 */
export function useMatterBotComputerReceipts(
  config: MatterApiConfig,
  botId: string,
  since: string | undefined,
  active = true,
) {
  const [receipts, setReceipts] = useState<readonly MatterBotComputerStep[]>([]);
  usePoll(active, 10_000, async (signal) => {
    const { steps } = await matterBotStageApi.steps(
      config,
      botId,
      { kinds: "control", since },
      signal,
    );
    if (signal.aborted) return;
    const next = computerReceipts(steps);
    setReceipts((current) =>
      current.length === next.length && current.at(-1)?.id === next.at(-1)?.id ? current : next,
    );
  });
  return receipts;
}

/**
 * Compact row where control went back: "You controlled Rex’s computer for 2 minutes on bank.com".
 * Usage: for each step from `useMatterBotComputerReceipts`, `<MatterBotComputerReceipt step botName onOpen />`.
 */
export function MatterBotComputerReceipt({
  step,
  botName,
  onOpen,
}: {
  step: MatterBotComputerStep;
  botName: string;
  onOpen?: (() => void) | undefined;
}) {
  const gt = useGT();
  const held = step.heldMs === undefined ? null : formatHeld(step.heldMs);
  const site = step.signInSite ?? step.host;
  const who = step.by === "you";
  const text = step.signInSite
    ? who
      ? gt`You signed in to ${{ site: step.signInSite }} on ${{ name: botName }}’s computer and gave control back`
      : gt`Another device signed in to ${{ site: step.signInSite }} on ${{ name: botName }}’s computer and gave control back`
    : held && site
      ? who
        ? gt`You controlled ${{ name: botName }}’s computer for ${{ held }} on ${{ site }}`
        : gt`Another device controlled ${{ name: botName }}’s computer for ${{ held }} on ${{ site }}`
      : held
        ? who
          ? gt`You controlled ${{ name: botName }}’s computer for ${{ held }}`
          : gt`Another device controlled ${{ name: botName }}’s computer for ${{ held }}`
        : who
          ? gt`You gave ${{ name: botName }}’s computer back`
          : gt`Another device gave ${{ name: botName }}’s computer back`;
  const time = new Date(step.at).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  const body = (
    <>
      <span className="mbs-receipt-lane">
        <HandIcon aria-hidden className="mbs-receipt-glyph" />
      </span>
      <span className="mbs-receipt-text">{text}</span>
      <time dateTime={step.at} className="mbs-time">
        {time}
      </time>
    </>
  );
  return onOpen ? (
    <button type="button" className="mbs-receipt" onClick={onOpen}>
      {body}
    </button>
  ) : (
    <div className="mbs-receipt">{body}</div>
  );
}
