import { EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2PendingBackgroundTask } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  countMatterPreviousAgents,
  deriveMatterWhisperRows,
  deriveMatterWhisperSegments,
  matterCommandTitle,
  matterWhisperAgentMarks,
  matterWhisperTurnClock,
  oldestMatterWhisperStart,
  type MatterWhisperSubagent,
} from "./whisper.ts";

const PARENT = ThreadId.make("parent");

function subagent(
  id: string,
  overrides: Partial<MatterWhisperSubagent> = {},
): MatterWhisperSubagent {
  return {
    id: NodeId.make(id),
    threadId: PARENT,
    runId: null,
    origin: "app_owned",
    driver: "claudeAgent" as never,
    providerInstanceId: "claudeAgent" as never,
    childThreadId: ThreadId.make(`child-${id}`),
    remoteChild: null,
    nativeTaskRef: null,
    title: `Agent ${id}`,
    status: "running",
    startedAt: DateTime.makeUnsafe("2026-11-26T10:00:00.000Z"),
    ...overrides,
  } as MatterWhisperSubagent;
}

function command(taskId: string): OrchestrationV2PendingBackgroundTask {
  return { taskId, kind: "command", description: "vp run dev\n--port 5173" } as never;
}

describe("matterWhisperAgentMarks", () => {
  it("resolves a linked machine's agent against that machine, never its label or this machine", () => {
    const remoteChild = {
      environmentId: EnvironmentId.make("linked"),
      threadId: ThreadId.make("there"),
      label: "Linked",
    } as never;
    const remote = {
      driver: "remote" as never,
      providerInstanceId: "work" as never,
      childThreadId: null,
      remoteChild,
    };
    const rows = deriveMatterWhisperRows({
      subagents: [subagent("local"), subagent("one", remote), subagent("two", remote)],
      backgroundTasks: [],
      fallbackTitle: "Subagent",
    });
    const here = [{ instanceId: "work", driver: "codex" as never }];
    const drivers = (there: typeof here | undefined) =>
      matterWhisperAgentMarks(rows, (row) => (row.remoteChild ? there : here)).map(
        (mark) => mark.driver,
      );
    expect(drivers(undefined)).toEqual(["claudeAgent", null]);
    expect(drivers([{ instanceId: "work", driver: "claudeAgent" as never }])).toEqual([
      "claudeAgent",
    ]);
  });
});

describe("deriveMatterWhisperSegments", () => {
  it("distinguishes a child waiting for its account from a running agent and keeps Stop available", () => {
    const child = subagent("one");
    const input = {
      subagents: [child],
      backgroundTasks: [],
      fallbackTitle: "Subagent",
    };
    const held = deriveMatterWhisperRows({
      ...input,
      childShells: [{ id: child.childThreadId!, activityRunWaitingForAccount: true }],
    });
    expect(held[0]).toMatchObject({
      waitingForAccount: true,
      status: "pending",
      stopTarget: { subagentId: child.id },
    });
    expect(oldestMatterWhisperStart(held)).toBeNull();
    const active = deriveMatterWhisperRows({
      ...input,
      childShells: [{ id: child.childThreadId!, activityRunWaitingForAccount: false }],
    });
    expect(active[0]?.status).toBe("running");
    expect(oldestMatterWhisperStart(active)).not.toBeNull();
  });

  it("is empty, hiding the pill, while nothing runs", () => {
    const rows = deriveMatterWhisperRows({
      subagents: [subagent("done", { status: "completed" })],
      backgroundTasks: [],
      fallbackTitle: "Subagent",
    });
    expect(
      deriveMatterWhisperSegments({ rows, serverCount: 0, runningAutomationCount: 0 }).segments,
    ).toEqual([]);
  });

  it("splits running agents from background commands, then servers and automations", () => {
    const rows = deriveMatterWhisperRows({
      subagents: [subagent("a"), subagent("b", { status: "completed" })],
      backgroundTasks: [command("dev")],
      fallbackTitle: "Subagent",
    });
    const summary = deriveMatterWhisperSegments({
      rows,
      serverCount: 2,
      runningAutomationCount: 1,
    });
    expect(summary.segments).toEqual(["agents", "commands", "servers", "automations"]);
    expect(summary.agents.map((row) => row.key)).toEqual(["subagent:a"]);
    expect(summary.commands.map((row) => row.title)).toEqual(["vp run dev"]);
  });

  it("keeps only the rich remote agent row when a task matches by id or remote thread", () => {
    const remoteChild = {
      environmentId: EnvironmentId.make("cloud"),
      threadId: ThreadId.make("remote"),
      label: "Matter Cloud 1",
    };
    const agent = subagent("delegate", { childThreadId: null, remoteChild });
    const rows = deriveMatterWhisperRows({
      subagents: [agent],
      backgroundTasks: [
        { kind: "subagent", taskId: agent.id },
        { kind: "subagent", taskId: "alias", remoteChild },
      ],
      fallbackTitle: "Subagent",
    });
    expect(rows).toMatchObject([{ key: "subagent:delegate", remoteChild }]);
  });

  it("gives each running agent its live step, unless the step only restates its title", () => {
    const rows = deriveMatterWhisperRows({
      subagents: [
        subagent("a", { progress: "Running **tests** in apps/web" }),
        subagent("b", { title: "Read the files", progress: "Running read the files" }),
      ],
      backgroundTasks: [command("dev")],
      fallbackTitle: "Subagent",
    });
    expect(rows.map((row) => row.step)).toEqual(["Running tests in apps/web", null, null]);
  });

  it("shows a server alone once its command has finished", () => {
    expect(
      deriveMatterWhisperSegments({ rows: [], serverCount: 1, runningAutomationCount: 0 }).segments,
    ).toEqual(["servers"]);
  });

  it("counts finished agents for the header's Agents row", () => {
    expect(
      countMatterPreviousAgents([
        subagent("a", { status: "completed" }),
        subagent("b", { status: "failed" }),
        subagent("c"),
      ]),
    ).toBe(2);
  });
});

describe("matterWhisperTurnClock", () => {
  it("counts from the turn, and from an older agent only once that turn is over", () => {
    const agents = [{ startedAtMs: Date.parse("2026-01-01T10:30:00.000Z") }];
    const early = "2026-01-01T09:00:00.000Z";
    const late = "2026-01-01T11:00:00.000Z";
    expect(matterWhisperTurnClock({ startedAt: early, over: false }, agents)).toBe(early);
    expect(matterWhisperTurnClock({ startedAt: early, over: true }, agents)).toBe(early);
    expect(matterWhisperTurnClock({ startedAt: late, over: false }, agents)).toBe(late);
    expect(matterWhisperTurnClock({ startedAt: late, over: true }, agents)).toBe(
      "2026-01-01T10:30:00.000Z",
    );
    expect(matterWhisperTurnClock({ startedAt: null, over: true }, [])).toBeNull();
  });
});

describe("matterCommandTitle", () => {
  it("keeps the program and its arguments", () => {
    expect(
      matterCommandTitle(
        "T3CODE_DEV_SEED=0 mise exec node@26.13.1 -- node_modules/.bin/vp run dev > /private/tmp/dev.log 2>&1",
      ),
    ).toBe("vp run dev");
    expect(matterCommandTitle("mise exec node@26.13.1 -- node matter/live-ui.mjs")).toBe(
      "node matter/live-ui.mjs",
    );
    expect(matterCommandTitle("cd apps/web && vp test run src/a.test.ts | tail -5")).toBe(
      "vp test run src/a.test.ts",
    );
    expect(matterCommandTitle("cd /foo && \\\n  xcodebuild -scheme App")).toBe(
      "xcodebuild -scheme App",
    );
    expect(matterCommandTitle("npx vite --port 5173")).toBe("vite --port 5173");
    expect(matterCommandTitle("vp run dev\n--port 5173")).toBe("vp run dev");
  });

  it("falls back to the first line when nothing is left", () => {
    expect(matterCommandTitle("FOO=1")).toBe("FOO=1");
  });
});
