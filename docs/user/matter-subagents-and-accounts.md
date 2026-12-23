# Agents and accounts

You can sign in to several accounts, of the same provider or different ones. When you ask an agent for subagents or parallel work, Matter spreads them over those accounts. When an account runs out of usage, the work can move to another one.

## Set it up

1. Add accounts in **Settings → Providers & models**.
2. Open **Settings → Threads**. **Multi-provider delegation** is on by default. Under **Delegation pool**, uncheck the accounts that agents shouldn't hand work to.
3. **Balance by usage pace** is on by default. It picks the account with the most usage to spend per hour before its limit resets.
4. **Subagents per account** is **No limit** by default. If you set a number, extra subagents wait until one finishes.
5. **Switch to an account with usage left** is also on by default. Under **Can be switched to**, uncheck the accounts you want left alone.

Then ask an agent to split a job up, for example "use three subagents to review these modules".

## Good to know

- Unchecking an account only stops Matter from picking it. You can still choose it in the model picker.
- While subagents run, a pill above the composer lists them with their current step. Open it to stop one or all of them. It also lists background commands and dev servers.
- To see running subagents under their thread in the sidebar, turn on **Show active subagents** in **Settings → Appearance**.
- The status bar shows how close each provider is to its tightest limit. Click one to see every account's limits and when they reset.
- **Orchestrate**, in the mode menu or with `/orchestrate`, makes the thread's agent plan and delegate instead of editing files itself. The messages you send are listed under **Your asks** until the agent has dealt with them.

[Subagents and delegation](./subagents.md) explains how to follow a subagent and where its approvals go.
