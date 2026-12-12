import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import { formatCount } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon } from "lucide-react";

import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../ui/collapsible";
import { botChatUsage, botSessionCost } from "./matterBotUsage.logic";

type Totals = ReturnType<typeof botChatUsage>["total"];

function tokenCounts(totals: Totals, locale: string, gt: ReturnType<typeof useGT>) {
  if (totals.input === null && totals.output === null) return gt`No token counts reported`;
  const input = totals.input === null ? gt`Unknown` : formatCount(totals.input, locale);
  const output = totals.output === null ? gt`Unknown` : formatCount(totals.output, locale);
  return totals.complete === totals.turns
    ? gt`${{ input }} input · ${{ output }} output`
    : gt`${{ input }} input · ${{ output }} output · Partial`;
}

export function MatterBotUsage({ thread }: { thread: ThreadStructure }) {
  const gt = useGT();
  const locale = useLocale();
  const { total, models } = botChatUsage(thread.attempts, thread.providerTurns);
  const hasCounts = total.input !== null || total.output !== null;
  const cost = botSessionCost(thread.thread, thread.providerThreads);
  return (
    <SettingsSection
      title={gt`Main chat usage`}
      headerAction={
        <Button variant="outline" size="xs" data-mns-push="" render={<Link to="/usage" />}>
          {gt`All usage`}
          <ArrowUpRightIcon />
        </Button>
      }
    >
      {total.turns === 0 ? (
        <SettingsRow title={gt`No finished provider turns in the loaded history`} />
      ) : (
        <Collapsible>
          <SettingsRow
            title={
              hasCounts
                ? gt`Reported tokens · ${{ tokens: formatCount((total.input ?? 0) + (total.output ?? 0), locale) }}`
                : gt`No token counts reported`
            }
            description={
              hasCounts
                ? tokenCounts(total, locale, gt)
                : gt`Some providers don’t report token counts for individual turns.`
            }
            status={gt`Finished turns in loaded history include routines and upkeep. Child chats and subagents are excluded.`}
            control={
              <CollapsibleTrigger render={<Button size="xs" variant="outline" data-mns-push="" />}>
                {gt`By model`}
                <ChevronDownIcon aria-hidden className="[[aria-expanded=true]_&]:rotate-180" />
              </CollapsibleTrigger>
            }
          />
          <CollapsiblePanel>
            <div className="space-y-2 px-3 pb-3 text-xs sm:px-4">
              <p className="text-muted-foreground">
                {gt`Finished turns with full counts · ${{ complete: formatCount(total.complete, locale) }} of ${{ turns: formatCount(total.turns, locale) }}`}
              </p>
              <dl className="space-y-1.5">
                {Array.from(models, ([model, counts]) => (
                  <div
                    key={model == null ? String(model) : `model:${model}`}
                    className="flex flex-wrap justify-between gap-x-3 gap-y-0.5"
                  >
                    <dt className="font-medium wrap-anywhere">
                      {model === null ? gt`Multiple models` : (model ?? gt`Model not reported`)}
                    </dt>
                    <dd className="text-muted-foreground tabular-nums">
                      {tokenCounts(counts, locale, gt)}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="text-muted-foreground">
                {gt`All usage covers other chats and computers. Its API estimates exclude unpriced records.`}
              </p>
            </div>
          </CollapsiblePanel>
        </Collapsible>
      )}
      {cost ? (
        <SettingsRow
          title={gt`Provider session cost · ${{ amount: cost.amount.toLocaleString(locale, { maximumSignificantDigits: 6 }) }} ${{ currency: cost.currency }}`}
          description={gt`The provider’s latest session estimate may include other work, omit earlier turns and differ from your bill.`}
        />
      ) : null}
    </SettingsSection>
  );
}
