import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { EnvironmentRequestInvalidError } from "@t3tools/contracts/environmentHttp";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../../test/render";
import { makeStreamingTimelineFixture, makeThreadFixture } from "../../../test-fixtures";
import { MatterBotTranscript } from "./MatterBotTranscript";

const state = vi.hoisted(() => ({ load: vi.fn(), session: "original", read: true }));

vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => state.load }));
vi.mock("~/state/session", async (original) => ({
  ...(await original<typeof import("~/state/session")>()),
  useEnvironmentSessionId: () => state.session,
  readPreparedConnection: () => ({ environmentId }),
  environmentSession: {
    sessionStateAtom: () =>
      Atom.make(
        AsyncResult.success({
          authenticated: true,
          sessionId: state.session,
          permissions: state.read ? ["orchestration:read"] : [],
        }),
      ),
  },
}));
vi.mock("~/state/shell", async (original) => ({
  ...(await original<typeof import("~/state/shell")>()),
  useEnvironmentShellStatus: () => "live",
  environmentShell: { statusAtom: () => Atom.make("live") },
}));
vi.mock("~/state/entities", () => ({
  readThreadShell: ({ threadId }: ScopedThreadRef) => (threadId === main.threadId ? root : topic),
}));

const environmentId = EnvironmentId.make("studio");
const main = { environmentId, threadId: matterBotMainThreadId("scout") };
const root = makeThreadFixture({ environmentId, id: main.threadId });
const { threadId, visibleTurnItems } = makeStreamingTimelineFixture();
const topic = makeThreadFixture({ environmentId, id: threadId, lineage: root.lineage });
const transcript = AsyncResult.success({
  threadId,
  title: "Review",
  updatedAt: visibleTurnItems[0]!.item.updatedAt,
  items: visibleTurnItems,
});

const view = (thread: ScopedThreadRef) => (
  <MatterBotTranscript
    main={main}
    thread={thread}
    projectId={root.projectId}
    title="Review"
    onDone={vi.fn()}
  />
);

function setup() {
  state.load.mockReset();
  state.session = "original";
  state.read = true;
}

it("discards a pending export on chat change and checks the original read session again before sharing", async () => {
  setup();
  const first = Promise.withResolvers<unknown>();
  state.load.mockReturnValueOnce(first.promise).mockResolvedValue(transcript);
  using clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  using download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await using screen = await render(view(main));
  const button = (name: string) => screen.getByRole("button", { name });
  const prepare = button("Export current chat…");
  expect(state.load).not.toHaveBeenCalled();
  await prepare.click();
  const signal = state.load.mock.calls[0]![1].signal;
  await screen.rerender(view({ environmentId, threadId }));
  expect(signal.aborted).toBe(true);
  await act(async () => first.resolve(transcript));
  expect(state.load).toHaveBeenCalledTimes(1);
  await prepare.click();
  expect(state.load.mock.calls[1]![0]).toEqual({ environmentId, input: { threadId } });
  await expect.element(button("Copy Markdown")).toBeVisible();
  expect(clipboard).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();

  state.read = false;
  await button("Download Markdown").click();
  expect(download).not.toHaveBeenCalled();
  state.read = true;
  await prepare.click();
  state.session = "other";
  await button("Copy Markdown").click();
  expect(clipboard).not.toHaveBeenCalled();
  await screen.rerender(view({ environmentId, threadId }));
  await expect.element(prepare).toBeVisible();
  await prepare.click();
  await button("Copy Markdown").click();
  expect(clipboard).toHaveBeenCalledWith(expect.stringContaining("Inspect"));
});

it("never offers a cancelled response in place of a later oversized chat", async () => {
  setup();
  const first = Promise.withResolvers<unknown>();
  const tooLarge = new EnvironmentRequestInvalidError({
    code: "invalid_request",
    reason: "thread_transcript_too_large",
    traceId: "test",
  });
  state.load
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(tooLarge)))
    .mockResolvedValue(transcript);
  using download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await using screen = await render(view({ environmentId, threadId }));
  const button = (name: string) => screen.getByRole("button", { name });
  await button("Export current chat…").click();
  await button("Cancel").click();
  await button("Export current chat…").click();
  await act(async () => first.resolve(transcript));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(button("Download Markdown").elements()).toHaveLength(0);
  await button("Retry").click();
  await expect.element(button("Download Markdown")).toBeVisible();
  expect(download).not.toHaveBeenCalled();
  await button("Download Markdown").click();
  expect(download).toHaveBeenCalledTimes(1);
});
