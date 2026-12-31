import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { chatVisitTracker } from "./chatVisit";

const fakes = vi.hoisted(() => ({
  shells: new Map<string, unknown>(),
  visits: [] as Array<unknown>,
}));

vi.mock("../../../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  const Effect = await import("effect/Effect");
  return {
    environmentThreadShells: {
      threadShellAtom: (ref: { readonly threadId: string }) => {
        const existing = fakes.shells.get(ref.threadId);
        if (existing !== undefined) return existing;
        const atom = Atom.make<unknown>(null);
        fakes.shells.set(ref.threadId, atom);
        return atom;
      },
    },
    threadEnvironment: {
      visit: {
        label: "test-visit",
        run: (_registry: unknown, value: unknown) => Effect.sync(() => fakes.visits.push(value)),
      },
    },
  };
});
vi.mock("../../../../connection/catalog", async () => {
  const { Atom } = await import("effect/reactivity");
  const generation = Atom.make(1);
  return { environmentCatalog: { sessionGenerationAtom: () => generation } };
});

const environmentId = EnvironmentId.make("env-chat-visit");

function at(seconds: number) {
  return `2026-01-01T00:00:${String(seconds).padStart(2, "0")}.000Z`;
}

// The tracker dedupes opens per thread in module state, so each test opens its own chat.
function openChat(name: string, shell: Record<string, unknown>) {
  vi.useFakeTimers({ now: Date.parse(at(20)) });
  const threadId = ThreadId.make(name);
  const registry = AtomRegistry.make();
  const shellAtom = fakes.shells.get(threadId) as Atom.Writable<unknown> | undefined;
  const atom = shellAtom ?? Atom.make<unknown>(null);
  fakes.shells.set(threadId, atom);
  registry.set(atom, {
    environmentId,
    id: threadId,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    ...shell,
  });
  registry.mount(chatVisitTracker({ environmentId, threadId }));
  return threadId;
}

afterEach(() => {
  fakes.visits.length = 0;
  vi.useRealTimers();
});

it("records the visit when a chat with an unseen failed run opens", () => {
  const threadId = openChat("chat-failed-run", {
    updatedAt: at(10),
    lastVisitedAt: at(0),
    latestRun: { completedAt: at(10) },
  });
  expect(fakes.visits).toEqual([
    { environmentId, input: { threadId, visitedAt: at(10), opened: true } },
  ]);
});

it("counts a snoozed chat that has woken as seen at its wake", () => {
  const threadId = openChat("chat-woken", {
    updatedAt: at(10),
    lastVisitedAt: at(5),
    snoozedUntil: at(15),
    latestRun: null,
  });
  expect(fakes.visits).toEqual([
    { environmentId, input: { threadId, visitedAt: at(15), opened: true } },
  ]);
});
