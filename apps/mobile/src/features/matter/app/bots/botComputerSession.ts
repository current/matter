import type { MatterBotComputerState } from "@t3tools/contracts/matterNativeBots";

import { createBotComputerText, type PhoneTarget, type PhoneTextIO } from "./botComputerText";

export type ComputerState = MatterBotComputerState;

type Change =
  | { take: boolean }
  | { awake: boolean; closeApps?: boolean }
  | { egress: string | null }
  | { recoverControl: string };

export interface ComputerView {
  readonly state: ComputerState | null;
  readonly apps: boolean;
  readonly url: string | null;
  readonly phase:
    | "connecting"
    | "connected"
    | "sleeping"
    | "reconnecting"
    | "disconnected"
    | "unavailable"
    | "offline";
  readonly pending: Change | null;
  readonly error: unknown;
  readonly phoneTarget: PhoneTarget | null;
  readonly phoneBusy: boolean;
}

export const initialComputerView: ComputerView = {
  state: null,
  apps: false,
  url: null,
  phase: "connecting",
  pending: null,
  error: null,
  phoneTarget: null,
  phoneBusy: false,
};

const BACKOFF = [750, 2_000, 5_000];
const POLL_MS = 5_000;
const CONNECT_MS = 15_000;

export function createBotComputerSession(io: {
  readonly phone?: PhoneTextIO;
  readonly read: () => Promise<ComputerState>;
  readonly change: (change: Change) => Promise<ComputerState>;
  readonly viewer: (input: boolean, apps: boolean) => Promise<string>;
  readonly onChangeError: (change: Change, error: unknown) => void;
  readonly publish: (view: ComputerView) => void;
}) {
  let view = initialComputerView;
  let active = false;
  let generation = 0;
  let retries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function update(patch: Partial<ComputerView>) {
    view = { ...view, ...patch };
    io.publish(view);
  }

  const text =
    io.phone &&
    createBotComputerText(
      io.phone,
      () => view,
      (phoneTarget, phoneBusy) => update({ phoneTarget, phoneBusy }),
    );

  // A poll, a ticket and even the previous WebView's disconnect can outlive a handoff.
  function invalidate() {
    clearTimeout(timer);
    text?.reset();
    return ++generation;
  }

  function lost(reason: "disconnected" | "unavailable", error: unknown = null) {
    invalidate();
    const delay = BACKOFF[retries++];
    update({
      url: null,
      pending: null,
      phase: delay === undefined ? reason : "reconnecting",
      error,
    });
    if (delay !== undefined) timer = setTimeout(() => void connect(), delay);
  }

  async function poll() {
    const id = generation;
    const previous = view.state;
    if (!previous) return;
    try {
      const state = await io.read();
      if (id !== generation) return;
      // A page load or a short-lived handshake must not replenish an endless retry loop.
      retries = 0;
      if (
        state.controller !== previous.controller ||
        state.egress !== previous.egress ||
        state.desktopApps !== previous.desktopApps ||
        state.mode !== previous.mode ||
        state.awake !== previous.awake
      ) {
        await show(state);
      } else {
        update({ state });
        timer = setTimeout(() => void poll(), POLL_MS);
      }
    } catch (error) {
      if (id === generation) lost("unavailable", error);
    }
  }

  async function show(state: ComputerState) {
    const id = invalidate();
    const apps = view.apps && state.desktopApps === true;
    if (state.awake === false) {
      update({ state, apps, url: null, pending: null, phase: "sleeping" });
      timer = setTimeout(() => void poll(), POLL_MS);
      return;
    }

    update({
      state,
      apps,
      pending: null,
      url: null,
      phase: retries ? "reconnecting" : "connecting",
    });
    try {
      const url = await io.viewer(state.controller === "you", apps);
      if (id !== generation) return;
      update({ url });
      timer = setTimeout(() => lost("disconnected"), CONNECT_MS);
    } catch (error) {
      if (id === generation) lost("disconnected", error);
    }
  }

  async function connect(change: Change | null = null) {
    if (!active || view.pending) return;
    const id = invalidate();
    update({
      pending: change,
      url: null,
      phase: retries ? "reconnecting" : "connecting",
      error: null,
    });
    if (change) {
      try {
        const state = await io.change(change);
        if (id === generation) await show(state);
        return;
      } catch (error) {
        if (id !== generation) return;
        io.onChangeError(change, error);
        // A timed-out write may already have taken effect. Only read back, never replay it.
        update({ pending: null });
      }
    }
    try {
      const state = await io.read();
      if (id === generation) await show(state);
    } catch (error) {
      if (id === generation) lost("unavailable", error);
    }
  }

  return {
    text,
    resume() {
      active = true;
      retries = 0;
      return connect();
    },
    pause() {
      active = false;
      invalidate();
      update({ url: null, pending: null, phase: "offline" });
    },
    async showApps(apps: boolean) {
      if (!active || !view.state?.desktopApps || view.pending || view.apps === apps) return;
      retries = 0;
      update({ apps });
      await connect();
    },
    change(change: Change) {
      retries = 0;
      return connect(change);
    },
    viewerEvent(url: string, event: string) {
      if (url !== view.url) return;
      if (event === "loading") text?.reset();
      if (event === "disconnected") {
        lost("disconnected");
        return;
      }
      // Old hosts never send a handshake message. Only those use page load as a fallback.
      const legacyLoad =
        event === "loaded" &&
        view.state?.awake === undefined &&
        view.state?.mode === undefined &&
        view.state?.viewers === undefined;
      if (view.phase === "connected" || !(event === "connected" || legacyLoad)) return;
      clearTimeout(timer);
      update({ phase: "connected" });
      timer = setTimeout(() => void poll(), POLL_MS);
    },
  };
}
