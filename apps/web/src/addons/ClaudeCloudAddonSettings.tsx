import type {
  ClaudeCloudAccountStatus,
  ClaudeCloudAddonSettings as ClaudeCloudSettingsValue,
  ClaudeCloudOffloadAdvice,
  ClaudeCloudOffloadPolicy,
  ClaudeCloudSettingsPatch,
  ClaudeCloudStatus,
  TrackedClaudeCloudSession,
} from "@t3tools/contracts";
import {
  CLAUDE_CLOUD_DELEGATION_RULES_MAX_LENGTH,
  ClaudeCloudOffloadPolicy as OffloadPolicySchema,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useState } from "react";

import {
  CLAUDE_CLOUD_OFFLOAD_POLICY_DESCRIPTIONS,
  CLAUDE_CLOUD_OFFLOAD_POLICY_HINTS,
  CLAUDE_CLOUD_OFFLOAD_POLICY_LABELS,
  CLAUDE_CLOUD_PROMPT_ANSWERING_HINTS,
  CLAUDE_CLOUD_PROMPT_ANSWERING_LABELS,
  CLAUDE_CLOUD_PROMPT_ANSWERING_ORDER,
  claudeCloudPermissionChoice,
  claudeCloudPermissionRequest,
  CLAUDE_CLOUD_OFFLOAD_POLICY_ORDER,
} from "../components/cloud/claudeCloudCopy";
import { ClaudeCloudPermissionSelect } from "../components/cloud/ClaudeCloudPermissionSelect";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import {
  fetchClaudeCloudStatus,
  forgetClaudeCloudSession,
  openClaudeCloudDialog,
  settle,
  updateClaudeCloudSettings,
} from "./claudeCloudApi";
import { formatMatterApiError, useMatterApiConfig } from "./matterApi";

const AUTOMATIC_ACCOUNT = "__automatic__";

const errorText = (error: unknown) => formatMatterApiError(error);

/**
 * Claude Cloud's card in Settings → Add-ons: account readiness, which account runs cloud
 * sessions, when agents offload heavy work, the user's rules for them, and the tracked sessions.
 */
export function ClaudeCloudAddonSettings({ canWrite }: { canWrite: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const config = useMatterApiConfig();
  const [status, setStatus] = useState<ClaudeCloudStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rulesDraft, setRulesDraft] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the add-on's settings and tracked sessions from the server; it never probes the CLI
  useEffect(() => {
    if (config === null) return;
    const controller = new AbortController();
    void fetchClaudeCloudStatus(config, { signal: controller.signal })
      .then((next) => {
        setError(null);
        setStatus(next);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(errorText(cause));
      });
    return () => controller.abort();
  }, [config]);

  const retryLoad = () => {
    if (config === null) return;
    setError(null);
    void fetchClaudeCloudStatus(config)
      .then(setStatus)
      .catch((cause: unknown) => setError(errorText(cause)));
  };

  if (status === null) {
    if (config === null) {
      return (
        <p className="text-xs text-muted-foreground" role="status">
          {gt`Connect to this computer to manage Claude Cloud.`}
        </p>
      );
    }
    return error ? (
      <div
        className="flex flex-wrap items-center gap-2 text-xs text-destructive-foreground"
        role="alert"
      >
        <span>{error}</span>
        <Button size="xs" variant="outline" onClick={retryLoad}>
          {gt`Retry`}
        </Button>
      </div>
    ) : (
      <p className="text-xs text-muted-foreground" role="status">
        <T>Loading Claude Cloud…</T>
      </p>
    );
  }

  const settings = status.settings;
  const promptAnswering = settings.promptAnswering ?? "ask";
  const rules = rulesDraft ?? settings.delegationRules;

  const refresh = async () => {
    if (config === null) return;
    setRefreshing(true);
    setError(null);
    const result = await settle(fetchClaudeCloudStatus(config, { refresh: true }));
    if (result.ok) setStatus(result.value);
    else setError(result.error);
    setRefreshing(false);
  };

  const save = async (patch: ClaudeCloudSettingsPatch) => {
    if (config === null) return;
    setSaving(true);
    setError(null);
    const result = await settle(updateClaudeCloudSettings(config, patch));
    if (result.ok) {
      const next: ClaudeCloudSettingsValue = result.value;
      setStatus((current) => (current === null ? current : { ...current, settings: next }));
      // The advice depends on the policy, so re-read it from the server.
      if (patch.offloadPolicy !== undefined) {
        void settle(fetchClaudeCloudStatus(config)).then((fresh) => {
          if (fresh.ok) setStatus(fresh.value);
        });
      }
      if (patch.delegationRules !== undefined) setRulesDraft(null);
    } else {
      setError(result.error);
    }
    setSaving(false);
  };

  const forget = async (session: TrackedClaudeCloudSession) => {
    if (config === null) return;
    setError(null);
    const result = await settle(forgetClaudeCloudSession(config, session.id));
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setStatus((current) =>
      current === null
        ? current
        : { ...current, sessions: current.sessions.filter((entry) => entry.id !== session.id) },
    );
  };

  const accountLabel = (instanceId: string) =>
    status.instances.find((instance) => instance.instanceId === instanceId)?.displayName ??
    instanceId;
  const selectedAccount = settings.defaultInstanceId ?? AUTOMATIC_ACCOUNT;
  const disabled = !canWrite || saving;

  return (
    <div className="flex flex-col gap-4 text-sm" data-claude-cloud-settings="">
      <section className="flex flex-col gap-2" aria-label={gt`Claude accounts`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            <T>Claude accounts</T>
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={!canWrite || refreshing}
            onClick={() => void refresh()}
          >
            {refreshing ? <T>Checking…</T> : <T>Refresh</T>}
          </Button>
        </div>
        {status.instances.length === 0 ? (
          <p className="text-muted-foreground">
            <T>No Claude instance is set up. Add one under Providers.</T>
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {status.instances.map((instance) => (
              <AccountRow
                key={instance.instanceId}
                displayName={instance.displayName}
                account={status.accounts.find(
                  (account) => account.instanceId === instance.instanceId,
                )}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-1.5" data-claude-cloud-offload="">
        <span className="text-xs text-muted-foreground">
          <T>Offload heavy work</T>
        </span>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <Select
            value={settings.offloadPolicy}
            disabled={disabled}
            onValueChange={(value) => {
              if (OffloadPolicySchema.literals.includes(value as ClaudeCloudOffloadPolicy)) {
                void save({ offloadPolicy: value as ClaudeCloudOffloadPolicy });
              }
            }}
          >
            <SelectTrigger size="sm" className="sm:w-56" aria-label={gt`Offload heavy work`}>
              <SelectValue>
                {m(CLAUDE_CLOUD_OFFLOAD_POLICY_LABELS[settings.offloadPolicy])}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {CLAUDE_CLOUD_OFFLOAD_POLICY_ORDER.map((policy) => (
                <SelectItem key={policy} value={policy}>
                  <span className="flex flex-col py-0.5">
                    <span>{m(CLAUDE_CLOUD_OFFLOAD_POLICY_LABELS[policy])}</span>
                    <span className="text-xs text-muted-foreground">
                      {m(CLAUDE_CLOUD_OFFLOAD_POLICY_HINTS[policy])}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {status.advice === undefined || settings.offloadPolicy === "off" ? null : (
            <OffloadAdviceLine advice={status.advice} />
          )}
        </div>
        <p className="max-w-prose text-xs text-muted-foreground">
          {m(CLAUDE_CLOUD_OFFLOAD_POLICY_DESCRIPTIONS[settings.offloadPolicy])}
        </p>
      </section>
      <section className="flex flex-col gap-1.5" data-claude-cloud-permissions="">
        <span className="text-xs text-muted-foreground">
          <T>Permissions for new sessions</T>
        </span>
        <ClaudeCloudPermissionSelect
          className="sm:w-56"
          value={claudeCloudPermissionChoice(settings.permissionLevel, settings.fullAccess)}
          disabled={disabled}
          onChange={(choice) => void save(claudeCloudPermissionRequest(choice))}
        />
        <p className="max-w-prose text-xs text-muted-foreground">
          <T>Agents' launches use it too. Change a running session from its page.</T>
        </p>
      </section>
      <section className="flex flex-col gap-1.5" data-claude-cloud-prompt-answering="">
        <span className="text-xs text-muted-foreground">
          <T>Permission prompts</T>
        </span>
        <Select
          value={promptAnswering}
          disabled={disabled}
          onValueChange={(value) => {
            if (value === "allow" || value === "ask") void save({ promptAnswering: value });
          }}
        >
          <SelectTrigger size="sm" className="sm:w-56" aria-label={gt`Permission prompts`}>
            <SelectValue>{m(CLAUDE_CLOUD_PROMPT_ANSWERING_LABELS[promptAnswering])}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {CLAUDE_CLOUD_PROMPT_ANSWERING_ORDER.map((answering) => (
              <SelectItem key={answering} value={answering}>
                <span className="flex flex-col py-0.5">
                  <span>{m(CLAUDE_CLOUD_PROMPT_ANSWERING_LABELS[answering])}</span>
                  <span className="text-xs text-muted-foreground">
                    {m(CLAUDE_CLOUD_PROMPT_ANSWERING_HINTS[answering])}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <p className="max-w-prose text-xs text-muted-foreground">
          <T>
            For sessions Matter launched or messaged. Questions and plans still go to the chat's
            agent or to you.
          </T>
        </p>
      </section>
      <label className="flex flex-col gap-1 sm:w-56">
        <span className="text-xs text-muted-foreground">
          <T>Account for cloud sessions</T>
        </span>
        <Select
          value={selectedAccount}
          disabled={disabled}
          onValueChange={(value) => {
            if (typeof value !== "string") return;
            void save({
              defaultInstanceId:
                value === AUTOMATIC_ACCOUNT
                  ? null
                  : (value as ClaudeCloudSettingsValue["defaultInstanceId"]),
            });
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Account for cloud sessions`}>
            <SelectValue>
              {selectedAccount === AUTOMATIC_ACCOUNT
                ? gt`First ready account`
                : accountLabel(selectedAccount)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value={AUTOMATIC_ACCOUNT}>{gt`First ready account`}</SelectItem>
            {status.instances.map((instance) => (
              <SelectItem key={instance.instanceId} value={instance.instanceId}>
                {instance.displayName}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </label>

      <div className="flex flex-col gap-1">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">
            <T>Custom delegation rules</T>
          </span>
          <Textarea
            size="sm"
            value={rules}
            maxLength={CLAUDE_CLOUD_DELEGATION_RULES_MAX_LENGTH}
            disabled={disabled || settings.offloadPolicy === "off"}
            placeholder={gt`Example: Only offload test suites that take over five minutes.`}
            onChange={(event) => setRulesDraft(event.target.value)}
          />
        </label>
        <span className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            <T>Agents see these rules and must give a reason that fits them.</T>
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled || rulesDraft === null || rulesDraft === settings.delegationRules}
            onClick={() => void save({ delegationRules: rules.trim() })}
          >
            <T>Save rules</T>
          </Button>
        </span>
      </div>

      <label className="flex items-center justify-between gap-3">
        <span className="flex flex-col">
          <span>
            <T>Push before launching</T>
          </span>
          <span className="text-xs text-muted-foreground">
            <T>Cloud sessions clone from GitHub, so unpushed commits are pushed first.</T>
          </span>
        </span>
        <Switch
          checked={settings.autoPushBeforeLaunch}
          disabled={disabled}
          onCheckedChange={(checked) => void save({ autoPushBeforeLaunch: Boolean(checked) })}
          aria-label={gt`Push before launching`}
        />
      </label>

      <section className="flex flex-col gap-2" aria-label={gt`Cloud sessions`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            <T>Cloud sessions</T>
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={!canWrite}
            onClick={() => openClaudeCloudDialog({ mode: "launch" })}
          >
            <T>Send to Claude Cloud…</T>
          </Button>
        </div>
        {status.sessions.length === 0 ? (
          <p className="text-muted-foreground">
            <T>No cloud sessions yet.</T>
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {status.sessions.map((session) => (
              <li
                key={session.id}
                className="flex flex-col gap-1.5 rounded-lg border px-3 py-2"
                data-claude-cloud-session={session.id}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{session.title}</span>
                  {session.createdBy === "agent" ? (
                    <Badge variant="info" size="sm">
                      <T>By an agent</T>
                    </Badge>
                  ) : null}
                </div>
                {session.lastReplyPreview ? (
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {session.lastReplyPreview}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="xs"
                    variant="outline"
                    render={<a href={session.url} target="_blank" rel="noreferrer" />}
                  >
                    <ExternalLinkIcon />
                    <T>Open in claude.ai</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canWrite}
                    onClick={() =>
                      openClaudeCloudDialog({ mode: "followup", sessionId: session.id })
                    }
                  >
                    <T>Send follow-up</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canWrite}
                    onClick={() =>
                      openClaudeCloudDialog({
                        mode: "teleport",
                        sessionId: session.id,
                        projectId: session.projectId,
                      })
                    }
                  >
                    {session.teleportedThreadId ? (
                      <T>Pull again to a local worktree</T>
                    ) : (
                      <T>Pull to local worktree</T>
                    )}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost-destructive"
                    disabled={!canWrite}
                    onClick={() => void forget(session)}
                  >
                    <T>Remove</T>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {error ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function AccountRow({
  displayName,
  account,
}: {
  displayName: string;
  account: ClaudeCloudAccountStatus | undefined;
}) {
  return (
    <li className="flex min-w-0 items-center gap-2" data-claude-cloud-account="">
      <span className="min-w-0 flex-1 truncate">{displayName}</span>
      {account === undefined ? (
        <Badge variant="outline" size="sm">
          <T>Not checked</T>
        </Badge>
      ) : account.ready ? (
        <Badge variant="success" size="sm">
          {account.planTier ? (
            <T>
              Ready · <Var>{account.planTier}</Var>
            </T>
          ) : (
            <T>Ready</T>
          )}
        </Badge>
      ) : (
        <Badge variant="warning" size="sm" title={account.detail}>
          {account.problem === "signed_out" ? (
            <T>Signed out</T>
          ) : account.problem === "cli_unavailable" ? (
            <T>Claude CLI not found</T>
          ) : account.problem === "api_key_auth" || account.problem === "not_claude_ai" ? (
            <T>Needs a claude.ai login</T>
          ) : (
            <T>Not ready</T>
          )}
        </Badge>
      )}
    </li>
  );
}

function OffloadAdviceLine({ advice }: { advice: ClaudeCloudOffloadAdvice }) {
  const reasons = advice.reasons.join(" · ");
  return (
    <p
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs"
      data-claude-cloud-advice={advice.level}
    >
      <span className="text-muted-foreground">
        <T>Right now</T>
      </span>
      {advice.level === "prefer_cloud" ? (
        <Badge variant="info" size="sm">
          <T>Prefers cloud</T>
        </Badge>
      ) : advice.level === "cloud_ok" ? (
        <Badge variant="info" size="sm">
          <T>Cloud for long jobs</T>
        </Badge>
      ) : advice.level === "prefer_local" ? (
        <Badge variant="outline" size="sm">
          <T>Stays local</T>
        </Badge>
      ) : (
        <Badge variant="warning" size="sm">
          <T>Unavailable</T>
        </Badge>
      )}
      {reasons === "" ? null : <span className="text-muted-foreground">{reasons}</span>}
    </p>
  );
}
