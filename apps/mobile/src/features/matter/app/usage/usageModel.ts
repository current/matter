import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  defaultInstanceIdForDriver,
  type ProviderDriverKind,
} from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPresentations,
  accountsWithLimits,
  remainingPercent,
  unshownFailedHubAccounts,
} from "@t3tools/shared/usageLimits";
import { cursorUsageWindowDetails, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../../../i18n/messages";

export interface UsageWindowModel {
  readonly key: string;
  readonly label: string;
  readonly window: ServerProviderUsageWindow;
  readonly remaining: number;
}

export interface UsageAccountModel {
  readonly key: string;
  /** Null when the section holds one account on one machine, so it needs no heading. */
  readonly name: string | null;
  readonly detail: string | null;
  readonly windows: readonly UsageWindowModel[];
}

export interface UsageNotice {
  readonly key: string;
  readonly text: string;
  /** `info` is an account without subscription limits; `warning` is a failed read. */
  readonly tone: "info" | "warning";
}

export interface UsageSectionModel {
  readonly key: string;
  /**
   * The provider, then the plan when its one account has no heading row to carry it:
   * "Codex · ChatGPT Plus", "Claude · Max 20x".
   */
  readonly title: string;
  /** The provider whose mark leads the header; null for a usage hub. */
  readonly driver: string | null;
  readonly accounts: readonly UsageAccountModel[];
  readonly notices: readonly UsageNotice[];
}

const providerName = (driver: ProviderDriverKind) =>
  resolveProviderInstanceDisplayName({ driver, instanceId: defaultInstanceIdForDriver(driver) });

/** "Claude Max 20x Subscription" reads "Claude Max 20x", as the Mac's usage popover shows it. */
function planName(plan: string | undefined): string | null {
  const name = plan?.replace(/\s+subscription$/i, "").trim();
  return name ? name : null;
}

function accountWindows(
  pool: LimitPool,
  account: LimitAccount,
  resolve: MessageResolver,
): readonly UsageWindowModel[] {
  const rows = displayLimitWindows(pool).flatMap((poolWindow) =>
    poolWindow.members
      .filter((member) => member.account.key === account.key)
      .map((member) => ({
        key: `${poolWindow.kind}:${poolWindow.id}:${member.window.id}`,
        label:
          (pool.driver === "cursor"
            ? cursorUsageWindowDetails(poolWindow.id, pool, resolve)?.label
            : null) ?? member.window.label,
        window: member.window,
        remaining: Math.round(remainingPercent(member.window)),
      })),
  );
  // Account-wide windows first, then the model-only ones such as Weekly · Opus.
  const scoped = (row: UsageWindowModel) => (row.window.modelIds?.length ?? 0) > 0;
  return [...rows.filter((row) => !scoped(row)), ...rows.filter(scoped)];
}

function accountDetail(account: LimitAccount, name: string, multiMachine: boolean): string | null {
  const plan = planName(account.plan);
  const where = multiMachine
    ? account.environments.map((environment) => environment.label).join(", ") || account.sourceLabel
    : account.environments.length === 0
      ? account.sourceLabel
      : null;
  const parts = [plan === name ? null : plan, where].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(" · ") : null;
}

const SOURCE_EMPTY = msg({ context: "a usage hub reported no accounts" })`No accounts reported.`;

function collectNotices(presentations: LimitPresentations, resolve: MessageResolver) {
  const multiMachine = presentations.size > 1;
  const byDriver = new Map<ProviderDriverKind, Map<string, UsageNotice>>();
  const other = new Map<string, UsageNotice>();
  const add = (driver: ProviderDriverKind | null, notice: UsageNotice) => {
    const target = driver === null ? other : (byDriver.get(driver) ?? new Map());
    if (driver !== null) byDriver.set(driver, target);
    if (!target.has(notice.text)) target.set(notice.text, notice);
  };
  const subject = (parts: ReadonlyArray<string | null | undefined>, text: string) => {
    const who = parts.filter((part): part is string => !!part);
    return who.length > 0 ? `${who.join(" · ")}: ${text}` : text;
  };
  const failedAccounts = unshownFailedHubAccounts(presentations);
  for (const [environmentId, presentation] of presentations) {
    const machine = multiMachine ? presentation.entry.target.label : null;
    for (const provider of accountsWithLimits(presentation.serverConfig?.providers ?? [])) {
      const limits = provider.usageLimits;
      // A bare unsupported means the account has no limits; an external usage link shows its message.
      if (
        !limits ||
        (limits.unavailable?.reason === "unsupported" &&
          (!limits.unavailable.message || limits.externalUsage))
      ) {
        continue;
      }
      const text = limitsNotice(limits, resolve);
      if (text === null) continue;
      const name = provider.displayName?.trim();
      add(provider.driver, {
        key: `${environmentId}:${provider.instanceId}`,
        text: subject(
          [
            name && name.toLowerCase() !== providerName(provider.driver).toLowerCase()
              ? name
              : null,
            machine,
          ],
          text,
        ),
        tone: limits.unavailable?.reason === "unsupported" ? "info" : "warning",
      });
    }
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      const sourceLabel = machine ? `${machine} · ${source.label}` : source.label;
      const key = `${environmentId}:${source.id}`;
      if (source.error) {
        add(null, { key, text: subject([sourceLabel], source.error), tone: "warning" });
      } else if (source.accounts.length === 0 && source.unreadProviders?.length) {
        add(null, {
          key,
          text: subject(
            [sourceLabel],
            resolve(
              msg`No Codex, Claude, or Grok accounts. Skipped ${{
                providers: source.unreadProviders.join(", "),
              }}.`,
            ),
          ),
          tone: "info",
        });
      } else if (
        (source.kind === "http" ? (source.quotaAccounts?.length ?? 0) : source.accounts.length) ===
        0
      ) {
        add(null, { key, text: subject([sourceLabel], resolve(SOURCE_EMPTY)), tone: "info" });
      }
      for (const account of source.accounts) {
        const name = failedAccounts.get(account);
        if (name === undefined) continue;
        add(account.driver, {
          key: `${key}:${account.id}`,
          text: subject([sourceLabel, name], limitsNotice(account.usageLimits, resolve) ?? ""),
          tone: "warning",
        });
      }
    }
  }
  return {
    byDriver: new Map([...byDriver].map(([driver, notices]) => [driver, [...notices.values()]])),
    other: [...other.values()],
  };
}

/**
 * One section per provider, each listing its accounts' windows (accounts signed in on several
 * machines appear once), then usage hubs that report quotas of their own.
 */
export function buildUsageSections(
  presentations: LimitPresentations,
  now: number,
  resolve: MessageResolver,
): { readonly sections: readonly UsageSectionModel[]; readonly notices: readonly UsageNotice[] } {
  const multiMachine = presentations.size > 1;
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const notices = collectNotices(presentations, resolve);
  const sections: UsageSectionModel[] = pools.map((pool) => {
    const title = providerName(pool.driver);
    const named = pool.accounts.length > 1 || multiMachine;
    const only = pool.accounts.length === 1 ? pool.accounts[0] : undefined;
    const plan = !named && only ? planName(only.plan) : null;
    return {
      key: `driver:${pool.driver}`,
      title: plan
        ? `${title}\u00a0· ${plan.startsWith(`${title} `) ? plan.slice(title.length + 1) : plan}`
        : title,
      driver: pool.driver,
      accounts: pool.accounts.map((account) => {
        const name =
          account.displayName ??
          account.email ??
          planName(account.plan) ??
          providerName(pool.driver);
        return {
          key: account.key,
          name: named ? name : null,
          detail: named ? accountDetail(account, name, multiMachine) : null,
          windows: accountWindows(pool, account, resolve),
        };
      }),
      notices: notices.byDriver.get(pool.driver) ?? [],
    };
  });
  for (const [driver, driverNotices] of notices.byDriver) {
    if (pools.some((pool) => pool.driver === driver)) continue;
    sections.push({
      key: `driver:${driver}`,
      title: providerName(driver),
      driver,
      accounts: [],
      notices: driverNotices,
    });
  }
  for (const source of collectHttpQuotaSources(presentations)) {
    sections.push({
      key: `source:${source.key}`,
      title: source.label,
      driver: null,
      accounts: (source.quotaAccounts ?? []).map((account) => ({
        key: account.id,
        name: account.label,
        detail: null,
        windows: account.windows.map((window) => ({
          key: `${window.kind}:${window.id}`,
          label: window.label,
          window,
          remaining: Math.round(remainingPercent(window)),
        })),
      })),
      notices: [],
    });
  }
  return { sections, notices: notices.other };
}
