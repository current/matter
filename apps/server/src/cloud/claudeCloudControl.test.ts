import { describe, expect, it } from "@effect/vitest";

import {
  autoAllowDecision,
  claudeCloudCodeSessionId,
  findOpenToolRequest,
  isAutoAllowable,
  openToolRequests,
  permissionResult,
} from "./claudeCloudControl.ts";

const prompt = (requestId: string, toolName: string, input: unknown) => ({
  type: "control_request",
  request_id: requestId,
  request: { subtype: "can_use_tool", tool_name: toolName, tool_use_id: "toolu_1", input },
});

describe("claudeCloudControl", () => {
  it("names v2 paths by the cse_ form of a session id", () => {
    expect(claudeCloudCodeSessionId("session_01ABC")).toBe("cse_01ABC");
    expect(claudeCloudCodeSessionId("cse_01ABC")).toBe("cse_01ABC");
  });

  it("finds a prompt only while the session still waits on it", () => {
    const open = prompt("r1", "Bash", { command: "ls" });
    expect(findOpenToolRequest([open], "r1")).toEqual(open.request);
    expect(findOpenToolRequest([open], "r2")).toBeNull();
    expect(
      findOpenToolRequest([open, { type: "control_cancel_request", request_id: "r1" }], "r1"),
    ).toBeNull();
    expect(
      findOpenToolRequest(
        [open, { type: "control_response", response: { subtype: "success", request_id: "r1" } }],
        "r1",
      ),
    ).toBeNull();
    expect(findOpenToolRequest([open, { type: "result" }], "r1")).toBeNull();
  });

  it("answers a question with the picked labels and refuses an empty answer", () => {
    const input = { questions: [{ question: "Which color?", options: [{ label: "Red" }] }] };
    const { request } = prompt("q", "AskUserQuestion", input);
    expect(permissionResult(request, { decision: "allow" })).toBe("answers_required");
    expect(
      permissionResult(request, { decision: "allow", answers: { "Which color?": "Red" } }),
    ).toEqual({
      behavior: "allow",
      updatedInput: { ...input, answers: { "Which color?": "Red" } },
      toolUseID: "toolu_1",
      tool_name: "AskUserQuestion",
    });
  });

  it("denies with words Claude can act on, and refuses an always-allow nothing offers", () => {
    const plan = prompt("p", "ExitPlanMode", { plan: "# Plan" }).request;
    expect(permissionResult(plan, { decision: "deny" })).toEqual({
      behavior: "deny",
      message: "The user wants to keep planning. Ask what to change.",
      toolUseID: "toolu_1",
    });
    expect(permissionResult(plan, { decision: "allow_always" })).toBe("no_always_allow");
  });

  it("lets Matter allow tool prompts, always when the session offers a rule, never questions or plans", () => {
    const switchEnv = {
      ...prompt("r1", "SwitchEnvironment", { environment_id: "env_1" }),
      request: {
        ...prompt("r1", "SwitchEnvironment", {}).request,
        permission_suggestions: [{ type: "addRules", behavior: "allow", rules: [] }],
      },
    };
    const bash = prompt("r2", "Bash", { command: "ls" });
    const question = prompt("r3", "AskUserQuestion", { questions: [{ question: "Which?" }] });
    const plan = prompt("r4", "ExitPlanMode", { plan: "# Plan" });
    const answered = { type: "control_response", response: { request_id: "r2" } };
    const open = openToolRequests([switchEnv, bash, answered, question, plan]);
    expect(open.map((entry) => entry.requestId)).toEqual(["r1", "r3", "r4"]);
    expect(open.filter((entry) => isAutoAllowable(entry.request)).map((e) => e.requestId)).toEqual([
      "r1",
    ]);
    expect(autoAllowDecision(switchEnv.request)).toBe("allow_always");
    expect(autoAllowDecision(bash.request)).toBe("allow");
    expect(openToolRequests([switchEnv, { type: "result" }])).toEqual([]);
  });
});
