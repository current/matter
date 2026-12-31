/* oxlint-disable shadcn/no-unknown-classes -- the `mob-*` classes come from the fork stylesheet matter/onboarding.css, which loads outside Tailwind. */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { CLAUDE_CLOUD_ADDON_ID } from "@t3tools/contracts/matterClaudeCloud";
import type { ServerProvider } from "@t3tools/contracts/server";
import { type ServerSettingsPatch, ServerSettingsError } from "@t3tools/contracts/settings";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { CircleCheckIcon } from "lucide-react";
import { type MouseEvent, useEffect, useId, useState } from "react";

import {
  getAddonStoreState,
  loadAddons,
  setAddonEnabled,
  useAddonStore,
} from "../../addons/addonStore";
import { useMatterApiConfig } from "../../addons/matterApi";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { updateIslandSettings, useIslandSettings } from "../../island/islandSettingsStore";
import { isMacPlatform } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { useOnboardingPermission } from "./onboardingPermission.matter";

const BOTS_ADDON = "matter-bots";
/** The agents that can have a summary ready early, as its row in Settings names them. */
const COMPACTION_DRIVERS = new Set<string>(["claudeAgent", "codex", "pi", "opencode"]);
const SUGGESTION_DRIVERS = new Set<string>(["claudeAgent", "codex"]);

const isSettingsError = Schema.is(ServerSettingsError);

type ExtraId = "cloud" | "accounts" | "compaction" | "suggestions" | "bots" | "island";

/** Everything setup offers that starts off, and how each is switched. Null can't work here. */
export function useOnboardingExtras(
  environmentId: EnvironmentId,
  readyAgents: ReadonlyArray<ServerProvider>,
) {
  const gt = useGT();
  const config = useMatterApiConfig(environmentId);
  const addons = useAddonStore();
  const settings = useEnvironmentSettings(environmentId);
  const persist = useAtomCommand(serverEnvironment.updateSettings, {
    label: "setup extras update",
    reportFailure: false,
  });
  const island = useIslandSettings();
  const [problems, setProblems] = useState<Partial<Record<ExtraId, string | null>>>({});
  // The notch panel exists only in the Mac app.
  const islandAvailable =
    window.desktopBridge?.island !== undefined && isMacPlatform(navigator.platform);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads which add-ons this machine has on
  useEffect(() => {
    if (config !== null) void loadAddons(config);
  }, [config]);

  const report = (id: ExtraId, problem: string | null) =>
    setProblems((current) => ({ ...current, [id]: problem }));

  const addon = (id: ExtraId, addonId: string) => {
    const entry = addons.entries.find((item) => item.manifest.id === addonId);
    return {
      on: entry?.state.enabled ?? false,
      disabled: config === null || addons.pendingIds.includes(addonId),
      problem: problems[id] ?? null,
      set: async (on: boolean) => {
        if (config === null) return;
        report(id, null);
        await setAddonEnabled(config, addonId, on);
        report(id, getAddonStoreState().error);
      },
    };
  };
  const setting = (id: ExtraId, on: boolean, patch: (on: boolean) => ServerSettingsPatch) => ({
    on,
    disabled: false,
    problem: problems[id] ?? null,
    set: async (next: boolean) => {
      report(id, null);
      const result = await persist({ environmentId, input: { patch: patch(next) } });
      if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      // Every other settings error names an operation and a file.
      const managed = isSettingsError(error) && error.operation === "write-managed-setting";
      report(id, managed ? error.message : gt`Try again.`);
    },
  });

  const hasAgent = (drivers: ReadonlySet<string>) =>
    readyAgents.some((provider) => drivers.has(provider.driver));
  // Matter only moves work to an account whose limits it can read.
  const measured = readyAgents.filter(
    ({ usageLimits }) => usageLimits && !usageLimits.unavailable && usageLimits.windows.length > 0,
  );

  return {
    cloud: hasAgent(new Set(["claudeAgent"])) ? addon("cloud", CLAUDE_CLOUD_ADDON_ID) : null,
    accounts:
      measured.length > 1
        ? setting("accounts", settings.fallbackToAvailableAccounts, (on) => ({
            fallbackToAvailableAccounts: on,
          }))
        : null,
    compaction: hasAgent(COMPACTION_DRIVERS)
      ? setting("compaction", settings.backgroundCompactionEnabled, (on) => ({
          backgroundCompactionEnabled: on,
        }))
      : null,
    suggestions: hasAgent(SUGGESTION_DRIVERS)
      ? setting("suggestions", settings.promptSuggestionsEnabled, (on) => ({
          promptSuggestionsEnabled: on,
        }))
      : null,
    bots: addon("bots", BOTS_ADDON),
    island: islandAvailable
      ? {
          on: island.enabled,
          disabled: false,
          problem: null,
          set: (on: boolean) => updateIslandSettings({ enabled: on }),
        }
      : null,
  };
}

type Extras = ReturnType<typeof useOnboardingExtras>;

export function OnboardingExtras({
  extras,
  hasAgent,
  change,
}: {
  readonly extras: Extras;
  readonly hasAgent: boolean;
  /** Carries the page across a choice that brings a card out or puts one away. */
  readonly change: (apply: () => void) => void;
}) {
  const gt = useGT();
  const { island } = extras;
  // Held here, so an answer outlasts the card it was given on.
  const microphone = useOnboardingPermission("microphone");
  return (
    <>
      <div className="mob-group">
        <ExtraRow
          title={gt`Claude Cloud`}
          description={gt`Runs long jobs on Anthropic's machines, on your plan.`}
          cost={gt`Needs a claude.ai sign-in and copies your GitHub repository there. Agents can start jobs, and Matter approves most edits and commands.`}
          extra={extras.cloud}
        />
        <ExtraRow
          title={gt`Background compaction`}
          description={gt`Summarizes long chats early, so they don't pause.`}
          cost={gt`In testing. Unused summaries still use your plan.`}
          extra={extras.compaction}
        />
        <ExtraRow
          title={gt`Switch to an account with usage left`}
          description={gt`When one account hits its limit, another takes over.`}
          cost={gt`The agent and model may change.`}
          extra={extras.accounts}
        />
        <ExtraRow
          title={gt`Suggest next prompt`}
          description={gt`Offers something to say when an agent finishes.`}
          cost={gt`Uses a little of your plan after each answer.`}
          extra={extras.suggestions}
        />
        <ExtraRow
          title={gt`Matter Bots`}
          description={gt`Assistants with their own name, memory and chat.`}
          cost={gt`Messages and routines use your plan.`}
          extra={extras.bots}
        />
        <ExtraRow
          title={gt`Matter Island`}
          description={gt`See and answer agents from the top of your screen.`}
          cost={gt`Listens for the Control key in every app.`}
          extra={island === null ? null : { ...island, set: (on) => change(() => island.set(on)) }}
        />
      </div>
      {island?.on ? (
        <PermissionCard
          permission={microphone}
          title={gt`Microphone`}
          reason={gt`Lets you hold Control in the Island and speak instead of typing.`}
        />
      ) : null}
      {hasAgent ? null : (
        <p className="mob-more">
          <T>Set up an agent to see the rest.</T>
        </p>
      )}
    </>
  );
}

const clickPoint = (event: MouseEvent) => ({ x: event.clientX, y: event.clientY });

/** One macOS permission a choice above it can use. Nothing waits for it. */
function PermissionCard({
  permission: { state, ask, openSettings },
  title,
  reason,
}: {
  readonly permission: ReturnType<typeof useOnboardingPermission>;
  readonly title: string;
  readonly reason: string;
}) {
  const id = useId();
  return (
    <div className="mob-group mob-permission" role="group" aria-labelledby={id}>
      <div>
        <h2 id={id}>{title}</h2>
        <p>
          {state === "refused" ? <T>Off for now. You can allow it in System Settings.</T> : reason}
        </p>
      </div>
      <div role="status">
        {state === "granted" ? (
          <span className="mob-allowed">
            <CircleCheckIcon aria-hidden />
            <T context="permission status">Allowed</T>
          </span>
        ) : null}
      </div>
      {state === "granted" ? null : state === "refused" ? (
        <Button
          size="sm"
          variant="outline"
          aria-describedby={id}
          onClick={(event) => openSettings(clickPoint(event))}
        >
          <T>Open Settings</T>
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          aria-describedby={id}
          disabled={state === "asking"}
          onClick={(event) => ask(clickPoint(event))}
        >
          <T context="verb, grant a permission">Allow</T>
        </Button>
      )}
    </div>
  );
}

function ExtraRow({
  title,
  description,
  cost,
  extra,
}: {
  readonly title: string;
  readonly description: string;
  readonly cost: string;
  readonly extra: {
    readonly on: boolean;
    readonly disabled: boolean;
    readonly problem: string | null;
    readonly set: (on: boolean) => void | Promise<void>;
  } | null;
}) {
  const id = useId();
  if (extra === null) return null;
  return (
    <label className="mob-extra">
      <span>
        <span id={id} className="mob-extra-title">
          {title}
        </span>
        <span id={`${id}-more`} className="mob-extra-text">
          {description} <span>{cost}</span>
        </span>
        <span role="alert" className="mob-extra-problem">
          {extra.problem === null ? null : (
            <T>
              Not saved. <Var>{extra.problem}</Var>
            </T>
          )}
        </span>
      </span>
      <Switch
        aria-labelledby={id}
        aria-describedby={`${id}-more`}
        checked={extra.on}
        disabled={extra.disabled}
        onCheckedChange={(on) => void extra.set(on)}
      />
    </label>
  );
}
