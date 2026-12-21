import {
  botPresetConnected,
  connectBotPreset,
  type BotPresetStep,
} from "@t3tools/client-runtime/matter/bot-app-search";
import {
  MATTER_BOT_MCP_CATEGORIES,
  searchMatterBotMcpPresets,
  type MatterBotConnection,
  type MatterBotMcpCategory,
  type MatterBotMcpPreset,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, ExternalLinkIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import type { MatterApiConfig } from "../../../addons/matterApi";
import { ensureLocalApi } from "../../../localApi";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { matterBotConnectionsApi as api } from "./matterBotConnectionsApi";
import { matterBotErrorMessage } from "./matterBotsApi";

export function usePresetConnect(
  config: MatterApiConfig | null,
  botId: string,
  onConnected?: () => void,
) {
  const gt = useGT();
  const [pending, setPending] = useState<string | null>(null);
  const [active, setActive] = useState<{ preset: MatterBotMcpPreset; step: BotPresetStep } | null>(
    null,
  );
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const cancel = () => {
    setActive(null);
    setError(null);
    setValue("");
  };
  const connect = async (preset: MatterBotMcpPreset) => {
    if (pending || !config) return;
    setPending(preset.id);
    setError(null);
    const step = active?.step ?? null;
    const tab =
      preset.auth === "oauth" && !step && !window.desktopBridge
        ? window.open("about:blank", "_blank", "popup,width=520,height=720")
        : null;
    if (tab) tab.opener = null;
    try {
      const next = await connectBotPreset(preset, step, value, {
        install: (input) => api.installPreset(config, botId, input),
        googleFinish: (input) => api.googleFinish(config, botId, input),
        read: () => api.state(config, botId),
      });
      if (next.kind === "problem") {
        tab?.close();
        setError(next.message);
      } else if (next === step) {
        setError(gt`Finish signing in, then check again.`);
      } else {
        setValue("");
        setActive({ preset, step: next });
        if (next.kind === "authorize") {
          if (tab) tab.location.replace(next.url);
          else if (window.desktopBridge) await ensureLocalApi().shell.openExternal(next.url);
        } else {
          tab?.close();
          if (next.kind === "connected") onConnected?.();
        }
      }
    } catch (cause) {
      tab?.close();
      setError(matterBotErrorMessage(cause));
    }
    setPending(null);
  };
  const step = active?.step;
  const token = step?.kind === "token";
  const panel =
    active && (step?.kind === "authorize" || token) ? (
      <form
        className="space-y-3 py-2"
        onSubmit={(event) => {
          event.preventDefault();
          void connect(active.preset);
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">{active.preset.name}</span>
          <a
            className="inline-flex items-center gap-1 text-xs underline"
            target="_blank"
            rel="noopener noreferrer"
            href={token ? active.preset.docs : step.url}
          >
            {token ? gt`Documentation` : gt`Open sign-in page`}
            <ExternalLinkIcon className="size-3" />
          </a>
        </div>
        {!token ? (
          <p className="text-xs text-muted-foreground">
            {step.google
              ? gt`Finish signing in, then check again.`
              : gt`After approving, paste the full address from the sign-in tab, even if the page couldn’t load.`}
          </p>
        ) : null}
        <Input
          type="password"
          autoComplete="off"
          value={value}
          disabled={!!pending}
          aria-label={token ? gt`Bearer token` : gt`Paste the URL from the sign-in tab`}
          placeholder={token ? gt`Bearer token` : gt`Paste the URL from the sign-in tab`}
          onChange={(event) => setValue(event.currentTarget.value)}
        />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={!!pending}
            onClick={cancel}
          >{gt`Back`}</Button>
          <Button
            type="submit"
            size="xs"
            disabled={!!pending || (!value.trim() && (token || !step.google))}
          >
            {!token && step.google && !value.trim() ? gt`I finished signing in` : gt`Connect`}
          </Button>
        </div>
      </form>
    ) : step?.kind === "connected" ? (
      <span role="status" className="text-xs">{gt`Connected`}</span>
    ) : null;
  return {
    connect,
    pending,
    panel,
    error,
    activePreset: active?.preset ?? null,
    activeStep: active?.step ?? null,
    cancel,
    clearError: () => setError(null),
  };
}

export function PresetApps({
  initialQuery,
  config,
  botId,
  connections,
  disabled,
  onConnected,
}: {
  initialQuery: string;
  config: MatterApiConfig;
  botId: string;
  connections: readonly MatterBotConnection[];
  disabled: boolean;
  onConnected: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<MatterBotMcpCategory | "all">("all");
  const { connect, pending, panel, error } = usePresetConnect(config, botId, onConnected);
  const results = searchMatterBotMcpPresets(query, category === "all" ? undefined : category);
  const labels = {
    all: gt`All apps`,
    featured: gt`Featured`,
    productivity: gt`Productivity`,
    developer: gt`Developer`,
    design: gt`Design`,
    data: gt`Data`,
    docs: gt`Documentation`,
  };
  return (
    <>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {panel ?? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-36 flex-1">
              <InputGroup>
                <InputGroupAddon>
                  <SearchIcon aria-hidden />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  value={query}
                  aria-label={gt`Search apps`}
                  placeholder={gt`Search apps`}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                />
              </InputGroup>
            </div>
            <div className="w-40 max-w-full">
              <Select
                value={category}
                onValueChange={(next) => {
                  if (next !== null) setCategory(next);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Category`}>
                  <SelectValue>{labels[category]}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="all">{labels.all}</SelectItem>
                  {MATTER_BOT_MCP_CATEGORIES.map((key) => (
                    <SelectItem key={key} value={key}>
                      {labels[key]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{gt`Tools marked read-only run freely. Other tools ask first.`}</p>
          {results.length ? (
            <ul className="grid max-h-[min(50vh,26rem)] grid-cols-1 gap-2 overflow-y-auto overscroll-contain p-0.5 sm:grid-cols-2">
              {results.map((preset) => {
                const connected = botPresetConnected(preset, connections);
                return (
                  <li key={preset.id} className="space-y-1.5 rounded-xl border bg-card p-3">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <a
                        className="inline-flex items-center gap-1 text-sm font-medium hover:underline"
                        href={preset.docs}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {preset.name}
                        <ExternalLinkIcon className="size-3 text-muted-foreground" />
                      </a>
                      {connected ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <CheckIcon className="size-3" />
                          {gt`Connected`}
                        </span>
                      ) : (
                        <Button
                          variant="outline"
                          size="xs"
                          aria-label={gt`Connect ${{ name: preset.name }}`}
                          disabled={disabled || !!pending}
                          onClick={() => void connect(preset)}
                        >
                          {pending === preset.id ? gt`Connecting…` : gt`Connect`}
                        </Button>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">{preset.description}</p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p role="status" className="text-sm">{gt`No matching apps`}</p>
          )}
        </>
      )}
    </>
  );
}
