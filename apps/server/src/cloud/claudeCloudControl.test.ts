import { describe, expect, it } from "@effect/vitest";

import {
  claudeCloudCodeSessionId,
  findOpenToolRequest,
  isAutoAllowable,
  narrowAlwaysAllowSuggestions,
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

  it("finds every prompt the session still waits on", () => {
    const answered = { type: "control_response", response: { request_id: "r2" } };
    const open = openToolRequests([
      prompt("r1", "Edit", {}),
      prompt("r2", "Bash", { command: "ls" }),
      answered,
      prompt("r3", "Read", {}),
    ]);
    expect(open.map((entry) => entry.requestId)).toEqual(["r1", "r3"]);
    expect(openToolRequests([prompt("r1", "Edit", {}), { type: "result" }])).toEqual([]);
  });

  const allows = (tool: string, input: unknown, ownBranch: string | null = "claude/fix-tests") =>
    isAutoAllowable(prompt("r", tool, input).request, ownBranch);
  const bash = (command: string) => allows("Bash", { command });

  it("allows in-sandbox work by itself", () => {
    for (const tool of [
      "Read",
      "Edit",
      "Write",
      "Glob",
      "Grep",
      "NotebookEdit",
      "TodoWrite",
      "Task",
    ]) {
      expect(allows(tool, {}), tool).toBe(true);
    }
    expect(bash("pnpm test && pnpm build")).toBe(true);
    expect(bash("git commit -am 'Fix flaky waits'")).toBe(true);
    expect(bash("git push")).toBe(true);
    expect(bash("git push -u origin claude/fix-tests")).toBe(true);
    expect(bash("git push origin HEAD")).toBe(true);
    expect(bash("curl -sSL https://example.com/install.json")).toBe(true);
    expect(bash("curl -sSf -X GET https://example.com/health")).toBe(true);
    expect(allows("WebFetch", { url: "https://docs.example.com", prompt: "Summarize" })).toBe(true);
  });

  it("sends outward-facing and irreversible commands to the chat's agent", () => {
    for (const command of [
      "npm publish",
      "pnpm build && pnpm publish --access public",
      "yarn npm publish",
      "bun publish",
      "cargo publish",
      "twine upload dist/*",
      "gh release create v1.2.0",
      "vercel --prod",
      "netlify deploy --prod",
      "fly deploy",
      "wrangler deploy",
      "terraform apply -auto-approve",
      "terraform destroy",
      "kubectl apply -f k8s/",
      "kubectl delete pod web-1",
      "helm upgrade web ./chart",
      "git push --force",
      "git push -f origin claude/fix-tests",
      "git push origin --delete old-branch",
      "git push origin main",
      "git push origin HEAD:main",
      "git push origin :claude/fix-tests",
      "make && git push origin release",
      "gh pr merge 42 --squash",
      "gh repo delete acme/app --yes",
      "curl -X POST https://api.example.com/v1/items",
      "curl -d '{\"a\":1}' https://api.example.com",
      "curl --data-binary @file https://api.example.com",
      "curl -F file=@a.zip https://upload.example.com",
      "curl --json '{\"a\":1}' https://api.example.com",
      "curl -sd x=1 https://api.example.com",
      "curl -sX POST https://api.example.com",
      "wget --post-data=x=1 https://example.com",
      "echo hi | mail -s hello ops@example.com",
      "ssh deploy@prod 'systemctl restart web'",
      "scp build.tar prod:/srv",
      "rsync -a dist/ prod:/srv/www",
    ]) {
      expect(bash(command), command).toBe(false);
    }
    // Without the session's branch, a push naming any branch waits for the agent.
    expect(allows("Bash", { command: "git push origin claude/fix-tests" }, null)).toBe(false);
  });

  it("sends MCP tools, questions, plans and unknown tools to the chat's agent", () => {
    expect(allows("mcp__github__create_issue", { title: "x" })).toBe(false);
    expect(allows("AskUserQuestion", { questions: [{ question: "Which?" }] })).toBe(false);
    expect(allows("ExitPlanMode", { plan: "# Plan" })).toBe(false);
    expect(allows("SwitchEnvironment", { environment_id: "env_1" })).toBe(false);
    expect(allows("WebFetch", { url: "https://example.com", method: "POST" })).toBe(false);
    expect(allows("WebFetch", { url: "file:///etc/passwd" })).toBe(false);
  });

  it("lets an agent's Always allow add only narrow rules", () => {
    const narrow = {
      type: "addRules",
      behavior: "allow",
      rules: [{ toolName: "Bash", ruleContent: "pnpm test" }],
    };
    const suggestions = [
      narrow,
      { type: "addRules", behavior: "allow", rules: [{ toolName: "Bash", ruleContent: "npm:*" }] },
      { type: "addRules", behavior: "allow", rules: [{ toolName: "mcp__github__merge" }] },
      { type: "setMode", mode: "bypassPermissions" },
    ];
    expect(narrowAlwaysAllowSuggestions(suggestions)).toEqual([narrow]);
    const request = {
      ...prompt("r", "Bash", { command: "pnpm test" }).request,
      permission_suggestions: suggestions,
    };
    expect(permissionResult(request, { decision: "allow_always", narrow: true })).toMatchObject({
      updatedPermissions: [narrow],
    });
    const wide = { ...request, permission_suggestions: suggestions.slice(1) };
    expect(permissionResult(wide, { decision: "allow_always", narrow: true })).toBe(
      "no_always_allow",
    );
  });

  it("reads a prompt with an empty questions list as a permission, not a question", () => {
    const request = prompt("r", "SomeTool", { questions: [] }).request;
    expect(permissionResult(request, { decision: "allow" })).toMatchObject({ behavior: "allow" });
  });
});
