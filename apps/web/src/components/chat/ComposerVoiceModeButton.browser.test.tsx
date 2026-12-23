import "~/index.css";

import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { MatterVoiceChatOrb } from "../../island/voiceOrb/MatterVoiceChatOrb";
import { probeNativeVoiceRuntime } from "../../island/voiceNativeRuntime";
import {
  registerHostBridge,
  resetVoiceAssistantStoreForTests,
  setVoiceModeOpen,
} from "../../island/voiceAssistantStore";
import { glideOnComposer } from "../../island/voiceOrb/voiceOrbGlide";
import { VoiceOrbOverlay } from "../../island/voiceOrb/VoiceOrbOverlay";
import { act, render } from "../../../test/render";

import { ComposerVoiceModeButton } from "./ComposerVoiceModeButton";

it("renders the native voice mode button and triggers onOpen on click", async () => {
  const onOpen = vi.fn();
  await using screen = await render(<ComposerVoiceModeButton onOpen={onOpen} />);

  const button = screen
    .getByRole("button", { name: "Start voice mode" })
    .element() as HTMLButtonElement;
  expect(button).toBeEnabled();

  await act(() => button.click());
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it("does not trigger onOpen when disabled", async () => {
  const onOpen = vi.fn();
  await using screen = await render(<ComposerVoiceModeButton disabled onOpen={onOpen} />);

  const button = screen
    .getByRole("button", { name: "Start voice mode" })
    .element() as HTMLButtonElement;
  expect(button).toBeDisabled();

  await act(() => button.click());
  expect(onOpen).not.toHaveBeenCalled();
});

it("shows keyboard focus on Interrupt and stops only the reply", async () => {
  const stop = vi.fn();
  const end = vi.fn();
  await using screen = await render(
    <VoiceOrbOverlay
      snapshot={{
        orbStyle: "cloud",
        orbState: "speaking",
        paused: false,
        level: 0,
        label: "Speaking",
        threadTitle: null,
        caption: null,
        muted: false,
        canMute: true,
        exception: null,
      }}
      onOpen={null}
      onToggleMute={vi.fn()}
      onEnd={end}
      onStop={stop}
      onAction={vi.fn()}
    />,
  );
  const button = screen.getByRole("button", { name: "Interrupt" }).element();
  await userEvent.keyboard("{Tab}");
  expect(button).toHaveFocus();
  expect(getComputedStyle(button).boxShadow).not.toBe("none");
  expect(getComputedStyle(button).cursor).toBe("pointer");
  await userEvent.keyboard("{Enter}");
  expect(stop).toHaveBeenCalledOnce();
  expect(end).not.toHaveBeenCalled();
});

it("keeps tracked work independent of speech and reveals the matching approval in chat", async () => {
  using cleanup = new DisposableStack();
  const listeners = new Set<(event: unknown) => void>();
  const started = Promise.withResolvers<number>();
  const command = vi.fn(async (input: { type: string; captureId: number }) => {
    if (input.type === "status") return { available: true };
    if (input.type === "start") started.resolve(input.captureId);
    return null;
  });
  vi.stubGlobal("desktopBridge", {
    getLocalEnvironmentEnabled: async () => false,
    getLocalEnvironmentBootstraps: () => [],
    voiceRuntime: {
      command,
      onEvent: (listener: (event: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  });
  cleanup.defer(() => vi.unstubAllGlobals());
  await probeNativeVoiceRuntime();
  cleanup.defer(
    registerHostBridge({
      getWorkspaceContext: vi.fn().mockReturnValue({
        threads: [{ environmentId: "mac", threadId: "task", title: "Production" }],
      }),
      executeClientAction: vi.fn(),
      transcribePcm: vi.fn(),
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "" }),
    }),
  );
  cleanup.defer(resetVoiceAssistantStoreForTests);
  setVoiceModeOpen(true);
  const captureId = await started.promise;
  const emit = (event: object) =>
    act(() => {
      for (const listener of listeners) listener({ ...event, captureId });
    });
  await using screen = await render(
    <div className="relative h-96" data-chat-composer-stack="">
      <div data-matter-voice-orb-slot="" />
      <MatterVoiceChatOrb thread={null} />
      <div data-chat-environment="other" data-chat-thread="task">
        <button data-request-id="r">Other request</button>
      </div>
      <div data-chat-environment="mac" data-chat-thread="task">
        <button data-request-id="r">Deploy request</button>
      </div>
    </div>,
  );
  await emit({ type: "status", status: "speaking", mode: "handsfree" });
  expect(screen.container.querySelector("[data-voice-label]")).toHaveTextContent("Speaking");
  const job = {
    type: "work",
    environmentId: "mac",
    threadId: "task",
    taskId: "one",
    requestId: "r",
    runId: "run",
    status: "needsInput",
    summary: "Deploy",
    turnId: 1,
    revision: 1,
  };
  await emit(job);
  await expect.element(screen.getByText("Production · Deploy")).toBeVisible();
  await screen.getByRole("button", { name: "Cancel task" }).click();
  expect(command).toHaveBeenLastCalledWith({ type: "cancel-work", taskId: "one", captureId });
  expect(screen.getByRole("button", { name: "Interrupt" }).element()).toBeVisible();
  await emit({ type: "idle-warning" });
  await expect.element(screen.getByText("Voice Mode ends in 30 seconds.")).toBeVisible();
  await screen.getByText("Review").click();
  await expect.element(screen.getByRole("button", { name: "Deploy request" })).toHaveFocus();
  expect(screen.router?.state.location.pathname).toBe("/mac/task");
});

it("glides the orb to its new place when the composer takes a card, and leaves its room alone", async () => {
  using cleanup = new DisposableStack();
  const stack = document.createElement("div");
  stack.style.cssText = "position:fixed;bottom:0;left:0;width:200px";
  stack.innerHTML = `<div><div style="height:80px"></div></div><div style="height:100px"></div>`;
  document.body.append(stack);
  cleanup.defer(() => stack.remove());
  const [room, composer] = stack.children as unknown as [HTMLElement, HTMLElement];
  const orb = room.firstElementChild!;
  cleanup.defer(glideOnComposer(orb, composer));
  const top = () => orb.getBoundingClientRect().top;
  const rested = top();

  composer.style.height = "300px";
  await vi.waitFor(() => expect(orb.getAnimations()).toHaveLength(1));
  expect(room.getBoundingClientRect().top).toBeCloseTo(rested - 200, 0);
  const [glide] = orb.getAnimations();
  glide!.pause();
  glide!.currentTime = 0;
  expect(top()).toBeCloseTo(rested, 0);
  glide!.finish();
  expect(top()).toBeCloseTo(rested - 200, 0);
});
