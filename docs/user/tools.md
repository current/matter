# MCP servers and skills

<<<<<<< refs/up/ours
T3 Code can add MCP servers to the agent sessions on an environment and hide skills from its
agents. Add, edit and remove servers in **Settings → Tools**, or ask an agent to add one: it asks you
for any key in a private card. Either way, a value marked **Secret** goes to T3 Code's secret store,
never into settings.json. You can also edit the environment's `userdata/settings.json` in
its data folder (`~/.matter`, or `~/.antimatter` on a Mac) yourself. T3 Code reads the file as soon as it's saved.
Agent sessions get the change when they next start.
||||||| refs/up/base
T3 Code can add MCP servers to the agent sessions on an environment and hide skills from its
agents. Add, edit and remove servers in **Settings → Tools**, or ask an agent to add one: it asks you
for any key in a private card. Either way, a value marked **Secret** goes to T3 Code's secret store,
never into settings.json. You can also edit the environment's `<t3-home>/userdata/settings.json`
(`~/.t3/userdata/settings.json` by default) yourself. T3 Code reads the file as soon as it's saved.
Agent sessions get the change when they next start.
=======
In **Settings → Tools**, select the environment and **All projects**. Choose **Add server** for a new configuration or **Found in your agents → Add** to copy an existing one. Both apply to the whole environment. For [one project](#per-project), ask an agent to add the server there.
>>>>>>> refs/up/theirs

Mark credentials **Secret**. Supply keys and sign in again on each host. To connect another app to T3 Code see [Outside agents](./outside-agents.md).

Command servers normally start on demand. Enable **Start with every session** for file watchers or ports. Codex picks up changes on the next message after background work finishes. For stale tools or startup failures run **Restart agent session** in the command palette.

## MCP servers

To edit `~/.t3/userdata/settings.json` on the host, use lowercase names starting with a letter, up to 48 letters, digits, underscores or hyphens. Names `t3-code` and `t3-code-direct` are reserved. Use variable references for secrets. Invalid JSON can reset behavior to defaults until fixed.

```json
{
  "mcpServers": {
    "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] },
    "github": {
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${GITHUB_TOKEN}" }
    }
  }
}
```

A missing host variable skips the server. Check the server log and [service environment](./background-service.md#configure-the-service-environment). Preserve `"valueRedacted": true` entries and set secrets again after renaming. To disable a server use `"enabled": false`.

For OAuth choose **Sign in** and finish in the browser. If registration is required, enter **OAuth client** in Settings. For sign-in managed by an individual agent, leave the server in that agent's own config.

These servers come on top of the ones each agent loads from its own config, which T3 Code never
edits. Claude, Codex, Grok Build, OpenCode, GitHub Copilot and the ACP agents (such as Kiro and Antigravity) get
them. An ACP agent that doesn't support URL servers gets only the command ones, plus the servers
T3 Code signed in to through the MCP gateway. OpenCode 1.x gets
them only when T3 Code starts the OpenCode server, not on one set by URL. Muse Code and Pi aren't
supported yet.

## Skills

`"disabledSkills": ["grill-me"]` hides those skills from agents on the environment. Use each skill's
exact name. Only Claude, Codex, OpenCode and GitHub Copilot apply it; other agents have no way to hide one skill, so they
can still use it.

## Per project

Select a project in **Settings → Tools** to edit, remove or sign in to its existing servers. To add a server manually, use the project ID under `projectSettingsOverrides` in `settings.json`.

```json
{
  "projectSettingsOverrides": {
    "<project id>": {
      "mcpServers": {
        "linear": { "enabled": false },
        "tracker": { "command": "tracker-mcp" }
      },
      "disabledSkills": { "grill-me": false, "prepare-pr": true }
    }
  }
}
```

A server with a command or URL is added to the project, replacing an environment server of the same
name. One with only `"enabled"` switches an environment server off or on for the project. Under
`disabledSkills`, `true` hides a skill in the project and `false` brings back one the environment
hides.
