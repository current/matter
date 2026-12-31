import { isMatterComputerText } from "@t3tools/contracts/matterNativeBots";
import * as Clipboard from "expo-clipboard";

import { uuidv4 } from "../../../../lib/uuid";
import type { ComputerView } from "./botComputerSession";

export type PhoneTarget = { readonly mode: "browser" | "desktop"; readonly revision: number };
type Action = "copy" | "paste";
type Viewer = { postMessage: (message: string) => void };
export interface PhonePreview {
  readonly action: Action;
  readonly value: string;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}
export interface PhoneTextIO {
  readonly viewer: (url: string) => Viewer | null;
  readonly confirm: (preview: PhonePreview) => void;
  readonly failed: () => void;
}

interface Operation {
  readonly id: string;
  readonly target: PhoneTarget;
  readonly action: Action;
  readonly viewer: Viewer;
  stage: "read" | "request" | "preview" | "write";
}

// The text lives only in the local read/result and the native confirmation callback.
export function createBotComputerText(
  io: PhoneTextIO,
  current: () => ComputerView,
  publish: (target: PhoneTarget | null, busy: boolean) => void,
) {
  let pending: Operation | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expires = 0;

  function cancel(target = current().phoneTarget) {
    clearTimeout(timer);
    pending = null;
    if (current().phoneBusy || current().phoneTarget !== target) publish(target, false);
  }

  function viewer(target: PhoneTarget) {
    const view = current();
    return view.phoneTarget === target &&
      view.url &&
      view.phase === "connected" &&
      !view.pending &&
      view.state?.controller === "you" &&
      view.state.mode === target.mode
      ? io.viewer(view.url)
      : null;
  }

  function live(op: Operation) {
    if (op !== pending) return false;
    if (Date.now() < expires && viewer(op.target) === op.viewer) return true;
    cancel();
    return false;
  }

  function finish(op: Operation, ok: boolean) {
    if (!live(op)) return;
    cancel();
    if (!ok) io.failed();
  }

  function enter(op: Operation, stage: Operation["stage"]) {
    clearTimeout(timer);
    op.stage = stage;
    const timeout = stage === "request" ? 10_000 : 60_000;
    expires = Date.now() + timeout;
    timer = setTimeout(() => {
      if (pending !== op || op.stage !== stage) return;
      const notify = stage !== "preview" && viewer(op.target) === op.viewer;
      cancel();
      if (notify) io.failed();
    }, timeout);
  }

  function request(op: Operation, value?: string) {
    enter(op, "request");
    const message = JSON.stringify({
      type: op.action === "copy" ? "phoneSelection" : "phoneInsert",
      id: op.id,
      revision: op.target.revision,
      value,
    });
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView takes a single string.
    op.viewer.postMessage(message);
  }

  async function commit(op: Operation, value: string) {
    if (!live(op) || op.stage !== "preview") return;
    try {
      if (op.action === "paste") {
        request(op, value);
      } else {
        enter(op, "write");
        finish(op, await Clipboard.setStringAsync(value, { ios: { localOnly: true } }));
      }
    } catch {
      finish(op, false);
    }
  }

  function preview(op: Operation, value: unknown) {
    if (!live(op)) return;
    if (!isMatterComputerText(value, op.target.mode === "desktop")) return finish(op, false);
    enter(op, "preview");
    io.confirm({
      action: op.action,
      value,
      onCancel: () => {
        if (pending === op && op.stage === "preview") cancel();
      },
      onConfirm: () => void commit(op, value),
    });
  }

  async function start(target: PhoneTarget, action: Action) {
    if (pending || (action === "copy" && target.mode !== "browser")) return;
    const webView = viewer(target);
    if (!webView) return;
    const op: Operation = {
      id: uuidv4().toLowerCase(),
      target,
      action,
      viewer: webView,
      stage: "read",
    };
    pending = op;
    publish(target, true);
    try {
      if (action === "copy") return request(op);
      enter(op, "read");
      const value = await Clipboard.getStringAsync({
        preferredFormat: Clipboard.StringFormat.PLAIN_TEXT,
      });
      preview(op, value);
    } catch {
      finish(op, false);
    }
  }

  function message(url: string, source: string, data: string) {
    const view = current();
    if (
      url !== view.url ||
      (source !== url && source !== url.split("#")[0]) ||
      view.phase !== "connected" ||
      view.pending ||
      view.state?.controller !== "you" ||
      !view.state.mode ||
      typeof data !== "string" ||
      data.length > 8192
    )
      return;
    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (!event || typeof event !== "object" || !("type" in event) || !("revision" in event)) return;
    const { revision } = event;
    if (event.type === "phoneReady") {
      const options = new URLSearchParams(url.split("#")[1]);
      if (options.get("phoneText") !== "1" || options.get("input") !== "1") return;
      const mode = view.state.mode;
      cancel(
        "mode" in event &&
          event.mode === mode &&
          typeof revision === "number" &&
          Number.isSafeInteger(revision) &&
          revision > 0
          ? { mode, revision }
          : null,
      );
      return;
    }
    const op = pending;
    if (
      event.type !== "phoneResult" ||
      !op ||
      op.stage !== "request" ||
      !("id" in event) ||
      event.id !== op.id ||
      revision !== op.target.revision ||
      !("ok" in event) ||
      typeof event.ok !== "boolean"
    )
      return;
    if (!event.ok) return finish(op, false);
    if (op.action === "copy") preview(op, "value" in event ? event.value : undefined);
    else finish(op, !("value" in event));
  }

  return { start, message, cancel: () => cancel(), reset: () => cancel(null) };
}
