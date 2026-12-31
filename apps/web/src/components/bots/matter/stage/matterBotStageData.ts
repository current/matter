import type {
  MatterBotComputerSteps,
  MatterBotComputerThumbnail,
} from "@t3tools/contracts/matterBotComputerSteps";
import type { MatterBotComputerState } from "@t3tools/contracts/matterNativeBots";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import {
  matterApiFetch,
  matterApiRequest,
  type MatterApiConfig,
} from "../../../../addons/matterApi";
import { observeIntersection } from "../../../../lib/observeIntersection";

const computerPath = (botId: string) =>
  "/api/mattr/native-bots/" + encodeURIComponent(botId) + "/computer";

export type ComputerStepsQuery = {
  readonly threadId?: string | undefined;
  readonly since?: string | undefined;
  readonly until?: string | undefined;
  readonly kinds?: "browser" | "control" | undefined;
  readonly limit?: number | undefined;
};

export const matterBotStageApi = {
  state: (config: MatterApiConfig, botId: string, signal?: AbortSignal) =>
    matterApiRequest<MatterBotComputerState>(config, computerPath(botId), signal ? { signal } : {}),
  steps: (
    config: MatterApiConfig,
    botId: string,
    query: ComputerStepsQuery,
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (value !== undefined) params.set(key, String(value));
    const search = params.size ? "?" + params.toString() : "";
    return matterApiRequest<MatterBotComputerSteps>(
      config,
      computerPath(botId) + "/frames" + search,
      signal ? { signal } : {},
    );
  },
  /** Frames are authenticated, so an `<img>` cannot load them by URL. */
  frame: async (config: MatterApiConfig, botId: string, stepId: string, signal?: AbortSignal) => {
    const response = await matterApiFetch(
      config,
      computerPath(botId) + "/frames/" + encodeURIComponent(stepId),
      signal ? { signal } : {},
    );
    if (!response.ok) throw new Error("frame " + response.status);
    return response.blob();
  },
  thumbnail: (config: MatterApiConfig, botId: string, signal?: AbortSignal) =>
    matterApiRequest<MatterBotComputerThumbnail>(
      config,
      computerPath(botId) + "/thumbnail",
      signal ? { signal } : {},
    ),
};

function useDocumentVisible() {
  const [visible, setVisible] = useState(() => !document.hidden);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the tab's visibility so hidden tabs stop fetching frames
  useEffect(() => {
    const sync = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return visible;
}

/** True while the element is near the viewport and the tab is visible. */
export function useOnScreen(ref: RefObject<Element | null>, rootMargin = "0px") {
  const [near, setNear] = useState(false);
  const visible = useDocumentVisible();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the element's intersection so off-screen previews stop fetching
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return observeIntersection(element, (entry) => setNear(entry.isIntersecting), { rootMargin });
  }, [ref, rootMargin]);
  return near && visible;
}

/**
 * Calls `load` now and then `everyMs` after each answer while `active`, one request at a time.
 * Stops as soon as `active` turns false, so nothing runs off screen.
 */
export function usePoll(
  active: boolean,
  everyMs: number,
  load: (signal: AbortSignal) => Promise<void>,
) {
  const run = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the bot's host only while the view is shown
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      await run(controller.signal).catch(() => undefined);
      if (!controller.signal.aborted) timer = setTimeout(() => void tick(), everyMs);
    };
    void tick();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [active, everyMs]);
}

/**
 * @public For the chat cards that will show who holds the computer.
 * Who holds the bot's computer and whether a site waits for a sign-in, for a chat card.
 * Polls every 5 seconds while `active`. Take over itself happens in the stage
 * (`MatterBotStageComputer`'s `takeOverRequest`), which owns the viewer's lease.
 */
export function useMatterBotComputerHold(
  config: MatterApiConfig | null,
  botId: string,
  active = true,
) {
  const [hold, setHold] = useState<{
    readonly site: string | null;
    readonly controller: MatterBotComputerState["controller"];
  } | null>(null);
  usePoll(active && config !== null, 5000, async (signal) => {
    if (!config) return;
    const state = await matterBotStageApi.state(config, botId, signal);
    if (signal.aborted) return;
    setHold((current) =>
      current?.site === state.site && current.controller === state.controller
        ? current
        : { site: state.site, controller: state.controller },
    );
  });
  return hold;
}
