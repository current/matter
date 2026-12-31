import {
  connectBotPreset,
  type BotPresetStep,
} from "@t3tools/client-runtime/matter/bot-app-search";
import type { MatterBotMcpPreset } from "@t3tools/contracts/matterBotMcpPresets";
import { useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";
import type { MatterApiConfig } from "../../../addons/matterApi";
import { ensureLocalApi } from "../../../localApi";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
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
