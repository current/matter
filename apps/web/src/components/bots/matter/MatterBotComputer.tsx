import {
  matterBotComputerViewerUrl,
  type MatterBotComputerState,
  type MatterBot,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { Button } from "../../ui/button";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { useMatterBotsQuery, matterBotErrorMessage } from "./matterBotsApi";

export function MatterBotComputer({ config, bot }: { config: MatterApiConfig; bot: MatterBot }) {
  const gt = useGT();
  const [revision, refresh] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lostUrl, setLostUrl] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const path = "/api/mattr/native-bots/" + encodeURIComponent(bot.id) + "/computer";
  const connection = useMatterBotsQuery(config.baseUrl + path + revision, async () => {
    const state = await matterApiRequest<MatterBotComputerState>(config, path);
    const { ticket } = await matterApiRequest<{ ticket: string }>(
      config,
      "/api/auth/websocket-ticket/media",
      { method: "POST" },
    );
    return {
      state,
      url: matterBotComputerViewerUrl(
        config.baseUrl,
        bot.id,
        ticket,
        state.controller === "you",
        gt`Keyboard`,
        gt`Return`,
      ),
    };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The remote viewer reports when its socket closes.
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.source === frame.current?.contentWindow &&
        event.data === "matter-computer-disconnected"
      )
        setLostUrl(frame.current?.src ?? null);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  const reconnect = () => {
    setLostUrl(null);
    setError(null);
    refresh((value) => value + 1);
  };
  const state = connection.data?.state;
  const checkOwner = useEffectEvent(async () => {
    if (!state || pending || document.hidden) return;
    const latest = await matterApiRequest<MatterBotComputerState>(config, path).catch(() => null);
    if (
      latest &&
      (latest.controller !== state.controller ||
        latest.egress !== state.egress ||
        latest.site !== state.site)
    )
      reconnect();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A second device can change the control lease while this viewer is open.
  useEffect(() => {
    const timer = setInterval(() => void checkOwner(), 5_000);
    return () => clearInterval(timer);
  }, []);
  const change = async (body: { take: boolean } | { egress: string | null }) => {
    setPending(true);
    try {
      await matterApiRequest(config, path, { method: "POST", body });
      reconnect();
    } catch (cause) {
      setError(matterBotErrorMessage(cause));
    }
    setPending(false);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div aria-live="polite" className="min-w-0 text-sm">
          {state?.controller === "you"
            ? gt`You’re in control`
            : state?.controller === "another-device"
              ? gt`Watching · Another device is in control`
              : state
                ? gt`${{ name: bot.name }} is in control`
                : gt`Connecting…`}
          {state?.site && (
            <p className="text-muted-foreground">{gt`Sign in needed on ${{ site: state.site }}`}</p>
          )}
        </div>
        {state && state.controller !== "another-device" && (
          <Button
            size="sm"
            disabled={pending}
            onClick={() => void change({ take: state?.controller === "bot" })}
          >
            {state.controller === "bot" ? gt`Take control` : gt`Give back`}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {connection.error ||
      (!connection.loading && lostUrl !== null && lostUrl === connection.data?.url) ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <p>{gt`Computer disconnected`}</p>
          <Button variant="outline" size="sm" onClick={reconnect}>{gt`Reconnect`}</Button>
        </div>
      ) : connection.data && !connection.loading ? (
        <iframe
          className="min-h-64 w-full flex-1 rounded-lg border"
          key={connection.data.url}
          ref={frame}
          title={gt`${{ name: bot.name }}’s computer`}
          src={connection.data.url}
          referrerPolicy="no-referrer"
        />
      ) : (
        <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Connecting…`}>
          <Spinner />
        </div>
      )}
      {state && (state.peers.length > 0 || state.egress) && (
        <details className="text-muted-foreground text-xs">
          <summary className="w-fit cursor-pointer">
            {gt`Route traffic through`} ·{" "}
            {state.peers.find((p) => p.environmentId === state.egress)?.label ??
              (state.egress ? gt`Unavailable machine` : gt`Bot host`)}
          </summary>
          <div className="pt-2">
            <Select
              value={state.egress ?? ""}
              disabled={pending || state.controller === "another-device"}
              onValueChange={(value) => void change({ egress: value || null })}
            >
              <SelectTrigger size="sm" aria-label={gt`Route traffic through`}>
                <SelectValue>
                  {state.egress
                    ? (state.peers.find((p) => p.environmentId === state.egress)?.label ??
                      gt`Unavailable machine`)
                    : gt`Bot host`}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="">{gt`Bot host`}</SelectItem>
                {state.peers.map((p) => (
                  <SelectItem key={p.environmentId} value={p.environmentId}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </details>
      )}
    </div>
  );
}
