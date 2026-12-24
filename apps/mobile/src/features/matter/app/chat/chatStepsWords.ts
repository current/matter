import { matterStepsCount, matterStepsFailed } from "@t3tools/client-runtime/matter/turn-steps";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { part, plural, useGT, useMessages } from "gt-react-native";

import type { ChatWorkGroup } from "./chatTranscriptRows";

export interface StepsWord {
  readonly text: string;
  readonly failed?: boolean;
}

/** A folded line's words, in the Mac's order: the time, what failed, then what came of the rest. */
export function useStepsWords(group: ChatWorkGroup): ReadonlyArray<StepsWord> {
  const gt = useGT();
  const m = useMessages();
  const { tally } = group;
  if (group.earlier) return [{ text: gt`Earlier work` }];
  if (group.live) {
    const count = matterStepsCount(tally);
    const failed = matterStepsFailed(tally);
    if (count === 0) return [{ text: gt`Working` }];
    const earlier = gt`${plural({ count }, { one: part`${{ count }} earlier step`, other: part`${{ count }} earlier steps` })}`;
    return failed === 0
      ? [{ text: earlier }]
      : [
          { text: earlier },
          {
            text: gt({ context: "steps of a running turn" })`${{ count: failed }} failed`,
            failed: true,
          },
        ];
  }
  const words: StepsWord[] = [];
  if (group.label) {
    const elapsedMs = group.endedAtMs - group.startedAtMs - group.waitedMs;
    // Steps with no completion time (Aside's thoughts) span a millisecond; that is no duration.
    const duration = elapsedMs < 1000 ? null : formatDuration(elapsedMs, m);
    words.push({
      text:
        group.label === "stopped"
          ? duration === null
            ? gt`You stopped this response`
            : gt`You stopped after ${{ duration }}`
          : group.label === "continued"
            ? duration === null
              ? gt`Continued`
              : gt`Continued for ${{ duration }}`
            : duration === null
              ? gt`Worked`
              : gt`Worked for ${{ duration }}`,
    });
  }
  const { agentsFailed, commandsFailed, stepsFailed, compactionsFailed } = tally;
  const { agentsFinished, agentsStopped, commandsFinished, commandsStopped } = tally;
  const { steps, updates, compactions } = tally;
  if (agentsFailed > 0) {
    words.push({
      failed: true,
      text: gt`${plural({ count: agentsFailed }, { one: part`${{ count: agentsFailed }} agent failed`, other: part`${{ count: agentsFailed }} agents failed` })}`,
    });
  }
  if (commandsFailed > 0) {
    words.push({
      failed: true,
      text: gt`${plural({ count: commandsFailed }, { one: part`${{ count: commandsFailed }} command failed`, other: part`${{ count: commandsFailed }} commands failed` })}`,
    });
  }
  // The turn's time already stands for its steps. As on the Mac, a run of them is one count.
  const allSteps = steps + stepsFailed;
  if (stepsFailed > 0 && !group.label) {
    words.push({
      failed: true,
      text: gt`${plural({ count: allSteps }, { one: part`${{ count: allSteps }} step, failed`, other: part`${{ count: allSteps }} steps, some failed` })}`,
    });
  }
  if (compactionsFailed > 0) {
    words.push({
      failed: true,
      text:
        words.length > 0
          ? gt({ context: "inside a line of steps" })`compaction failed`
          : gt({ context: "starts a line of steps" })`Compaction failed`,
    });
  }
  if (agentsFinished > 0) {
    words.push({
      text: gt`${plural({ count: agentsFinished }, { one: part`${{ count: agentsFinished }} agent finished`, other: part`${{ count: agentsFinished }} agents finished` })}`,
    });
  }
  if (agentsStopped > 0) {
    words.push({
      text: gt`${plural({ count: agentsStopped }, { one: part`${{ count: agentsStopped }} agent stopped`, other: part`${{ count: agentsStopped }} agents stopped` })}`,
    });
  }
  if (commandsFinished > 0) {
    words.push({
      text: gt`${plural({ count: commandsFinished }, { one: part`${{ count: commandsFinished }} command finished`, other: part`${{ count: commandsFinished }} commands finished` })}`,
    });
  }
  if (commandsStopped > 0) {
    words.push({
      text: gt`${plural({ count: commandsStopped }, { one: part`${{ count: commandsStopped }} command stopped`, other: part`${{ count: commandsStopped }} commands stopped` })}`,
    });
  }
  if (steps > 0 && stepsFailed === 0 && !group.label) {
    words.push({
      text: gt`${plural({ count: steps }, { one: part`${{ count: steps }} step`, other: part`${{ count: steps }} steps` })}`,
    });
  }
  if (updates > 0) {
    words.push({
      text: gt`${plural({ count: updates }, { one: part`${{ count: updates }} update`, other: part`${{ count: updates }} updates` })}`,
    });
  }
  if (compactions > 0) {
    words.push({
      text:
        words.length > 0
          ? gt({ context: "inside a line of steps" })`context compacted`
          : gt({ context: "starts a line of steps" })`Context compacted`,
    });
  }
  return words.length > 0 ? words : [{ text: gt`Worked` }];
}
